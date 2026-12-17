/**
 * Fournisseur API-Football (api-sports.io) : ≈ 1 200 compétitions (toutes divisions, jeunes, féminines, coupes,
 * sélections), scores live, statistiques, événements et cotes réelles de bookmaker.
 * Nécessite un abonnement : APIFOOTBALL_KEY dans backend/.env, FIXTURE_PROVIDER=apifootball.
 *
 * Consommation (plan payant conseillé) : calendrier = 1 requête par jour couvert toutes les 10 min,
 * live = 1 requête toutes les 30 s, cotes = quelques pages par jour une fois par heure,
 * stats = 1 requête par match regardé toutes les 30 s.
 */
const env = require('../config/env');
const { decimalToProb } = require('../services/oddsEngine');

const BASE = 'https://v3.football.api-sports.io';

async function get(path) {
  if (!env.apiFootball.key) throw new Error('APIFOOTBALL_KEY manquant dans backend/.env');
  const res = await fetch(`${BASE}${path}`, { headers: { 'x-apisports-key': env.apiFootball.key } });
  if (!res.ok) throw new Error(`API-Football ${res.status} ${path}`);
  const data = await res.json();
  // L'API répond 200 avec un objet errors en cas de quota dépassé / clé invalide
  const errors = data.errors && (Array.isArray(data.errors) ? data.errors : Object.values(data.errors));
  if (errors && errors.length) throw new Error(`API-Football ${JSON.stringify(data.errors)}`);
  return data;
}

// Toutes les pages d'une ressource paginée (odds)
async function getAllPages(path) {
  const first = await get(path);
  const out = [...(first.response || [])];
  const total = (first.paging && first.paging.total) || 1;
  for (let page = 2; page <= total; page++) {
    const next = await get(`${path}${path.includes('?') ? '&' : '?'}page=${page}`);
    out.push(...(next.response || []));
  }
  return out;
}

const STATUS = {
  TBD: 'scheduled', NS: 'scheduled',
  '1H': 'live', '2H': 'live', ET: 'live', BT: 'live', P: 'live', LIVE: 'live', INT: 'live', SUSP: 'live',
  HT: 'halftime',
  FT: 'finished', AET: 'finished', PEN: 'finished', AWD: 'finished', WO: 'finished',
  PST: 'postponed', CANC: 'cancelled', ABD: 'cancelled',
};

// Grandes compétitions en tête du menu (identifiants API-Football)
const PRIORITY = [2, 39, 140, 135, 78, 61, 3, 848, 1, 4, 9, 6, 5, 13, 94, 88, 203, 144, 179, 307, 253, 262, 71, 128, 10, 202, 200, 233, 186];
const sortOrderOf = (id) => (PRIORITY.includes(id) ? 10 + PRIORITY.indexOf(id) : 100);

// Cotes 1X2 réelles (bookmaker configuré), en cache une heure par jour
const oddsCache = new Map(); // 'YYYY-MM-DD' -> { at, byFixture: Map(id -> { home, draw, away }) }

async function oddsForDate(date) {
  const cached = oddsCache.get(date);
  if (cached && Date.now() - cached.at < 3600 * 1000) return cached.byFixture;
  const byFixture = new Map();
  try {
    const rows = await getAllPages(`/odds?date=${date}&bookmaker=${env.apiFootball.bookmaker}`);
    for (const r of rows) {
      const bm = (r.bookmakers || [])[0];
      const bet = bm && (bm.bets || []).find((b) => b.id === 1 || b.name === 'Match Winner');
      if (!bet) continue;
      const v = (name) => decimalToProb((bet.values.find((x) => x.value === name) || {}).odd);
      const home = v('Home');
      const draw = v('Draw');
      const away = v('Away');
      if (home && draw && away) byFixture.set(r.fixture.id, { home, draw, away });
    }
  } catch (err) {
    console.warn('[api-football] cotes', date, err.message);
    if (cached) return cached.byFixture;
  }
  oddsCache.set(date, { at: Date.now(), byFixture });
  return byFixture;
}

function mapFixture(f, odds) {
  const status = STATUS[f.fixture.status.short] || 'scheduled';
  const started = ['live', 'halftime', 'finished'].includes(status);
  const country = f.league.country && f.league.country !== 'World' ? f.league.country : 'International';
  const team = (t) => ({ externalId: String(t.id), name: t.name, logo: t.logo || null });
  return {
    externalId: String(f.fixture.id),
    league: {
      externalId: `af-${f.league.id}`, name: f.league.name, country, logo: f.league.logo || null,
      sortOrder: sortOrderOf(f.league.id),
    },
    home: team(f.teams.home),
    away: team(f.teams.away),
    startTime: new Date(f.fixture.date),
    status,
    minute: started ? f.fixture.status.elapsed || null : null,
    homeScore: started ? f.goals.home ?? 0 : null,
    awayScore: started ? f.goals.away ?? 0 : null,
    marketProbs: (odds && odds.get(f.fixture.id)) || null,
  };
}

// Filtre optionnel : LEAGUES=39,140,… (identifiants API-Football) ; LEAGUES=all ou vide = toutes
function leagueFilter(leagues) {
  const ids = leagues.filter((l) => /^\d+$/.test(l)).map(Number);
  return (f) => !ids.length || ids.includes(f.league.id);
}

const isoDay = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

// ---- Statistiques + événements (une seule requête : /fixtures?id= inclut statistics et events)
const STAT_TYPES = {
  'Ball Possession': 'possession', 'Total Shots': 'shots', 'Shots on Goal': 'shotsOnTarget', 'Corner Kicks': 'corners',
  Fouls: 'fouls', 'Yellow Cards': 'yellow', 'Red Cards': 'red', Offsides: 'offsides', 'Goalkeeper Saves': 'saves',
};

function eventType(e) {
  const detail = (e.detail || '').toLowerCase();
  if (e.type === 'Goal') {
    if (detail.includes('own')) return 'ownGoal';
    if (detail.includes('missed')) return 'penalty';
    return 'goal';
  }
  if (e.type === 'Card') return detail.includes('red') ? 'red' : 'yellow';
  if (e.type === 'subst') return 'sub';
  return null;
}

function parseFixtureDetail(f) {
  const homeId = f.teams.home.id;
  const sideOf = (teamId) => (teamId === homeId ? 'home' : teamId === f.teams.away.id ? 'away' : null);
  const stats = { home: {}, away: {} };
  for (const block of f.statistics || []) {
    const side = sideOf(block.team && block.team.id);
    if (!side) continue;
    for (const st of block.statistics || []) {
      const key = STAT_TYPES[st.type];
      if (!key || st.value === null || st.value === undefined) continue;
      stats[side][key] = Number(String(st.value).replace('%', '')) || 0;
    }
  }
  if (stats.away.fouls !== undefined) stats.home.freeKicks = stats.away.fouls;
  if (stats.home.fouls !== undefined) stats.away.freeKicks = stats.home.fouls;
  // Pas de position sur le terrain chez API-Football : x/y null (le Live Info affiche l'action sans marqueur)
  const events = (f.events || [])
    .map((e) => ({
      type: eventType(e),
      side: sideOf(e.team && e.team.id),
      minute: (e.time && e.time.elapsed) || null,
      text: [e.player && e.player.name, e.detail].filter(Boolean).join(' — ') || null,
      x: null,
      y: null,
    }))
    .filter((e) => e.type);
  return { stats, events: events.slice(-40), colors: { home: null, away: null } };
}

module.exports = {
  name: 'apifootball',

  // Calendrier : veille + APIFOOTBALL_DAYS jours
  async fetchFixtures(leagues) {
    const keep = leagueFilter(leagues);
    const days = Array.from({ length: env.apiFootball.days + 1 }, (_, i) => isoDay(i - 1));
    const out = [];
    for (const day of days) {
      try {
        const [data, odds] = await Promise.all([get(`/fixtures?date=${day}`), oddsForDate(day)]);
        for (const f of data.response || []) if (keep(f)) out.push(mapFixture(f, odds));
      } catch (err) {
        console.warn('[api-football] calendrier', day, err.message);
      }
    }
    return out;
  },

  // Live : tous les matchs en cours + ceux du jour (terminés récemment, pour le règlement)
  async fetchLive(leagues) {
    const keep = leagueFilter(leagues);
    const [live, today] = await Promise.all([
      get('/fixtures?live=all').catch((err) => { console.warn('[api-football] live', err.message); return { response: [] }; }),
      get(`/fixtures?date=${isoDay(0)}`).catch(() => ({ response: [] })),
    ]);
    const byId = new Map();
    for (const f of [...(today.response || []), ...(live.response || [])]) if (keep(f)) byId.set(f.fixture.id, f);
    return [...byId.values()].map((f) => mapFixture(f, null));
  },

  async fetchStats(match) {
    const data = await get(`/fixtures?id=${match.externalId}`);
    const f = (data.response || [])[0];
    if (!f) throw new Error('match introuvable');
    return parseFixtureDetail(f);
  },

  // Exposé pour les tests
  _parse: { mapFixture, parseFixtureDetail },
};

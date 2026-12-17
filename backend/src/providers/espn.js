/**
 * Fournisseur ESPN (API publique gratuite, sans clé).
 * Fournit calendrier, scores live et cotes pré-match 1X2 / total (DraftKings) quand disponibles.
 */
const { americanToProb } = require('../services/oddsEngine');

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';

// Pays d'une compétition à partir du préfixe de son code ESPN (eng.1 -> England, uefa.champions -> Europe…)
const PREFIX_COUNTRY = {
  eng: 'England', esp: 'Spain', ita: 'Italy', ger: 'Germany', fra: 'France', por: 'Portugal', ned: 'Netherlands',
  bel: 'Belgium', tur: 'Turkey', sco: 'Scotland', gre: 'Greece', aut: 'Austria', sui: 'Switzerland', den: 'Denmark',
  nor: 'Norway', swe: 'Sweden', fin: 'Finland', irl: 'Ireland', nir: 'Northern Ireland', wal: 'Wales', rus: 'Russia',
  ukr: 'Ukraine', pol: 'Poland', cze: 'Czechia', cro: 'Croatia', srb: 'Serbia', rou: 'Romania', bul: 'Bulgaria',
  hun: 'Hungary', svk: 'Slovakia', svn: 'Slovenia', cyp: 'Cyprus', isr: 'Israel', isl: 'Iceland',
  usa: 'USA', can: 'Canada', mex: 'Mexico', crc: 'Costa Rica', hon: 'Honduras', gua: 'Guatemala', slv: 'El Salvador',
  pan: 'Panama', jam: 'Jamaica', bra: 'Brazil', arg: 'Argentina', col: 'Colombia', chi: 'Chile', per: 'Peru',
  uru: 'Uruguay', ecu: 'Ecuador', par: 'Paraguay', bol: 'Bolivia', ven: 'Venezuela',
  ksa: 'Saudi Arabia', uae: 'UAE', qat: 'Qatar', jpn: 'Japan', kor: 'South Korea', chn: 'China', aus: 'Australia',
  ind: 'India', idn: 'Indonesia', tha: 'Thailand', mys: 'Malaysia', sgp: 'Singapore', vie: 'Vietnam',
  rsa: 'South Africa', nga: 'Nigeria', gha: 'Ghana', ken: 'Kenya', uga: 'Uganda', zim: 'Zimbabwe', zam: 'Zambia',
  tun: 'Tunisia', mar: 'Morocco', egy: 'Egypt', alg: 'Algeria',
  uefa: 'Europe', conmebol: 'South America', concacaf: 'North America', caf: 'Africa', afc: 'Asia', ofc: 'Oceania',
  fifa: 'International', club: 'International', global: 'International',
};
const countryOf = (slug) => PREFIX_COUNTRY[String(slug).split('.')[0]] || 'International';

// Ordre d'affichage (menu « top compétitions ») : grandes compétitions d'abord
const PRIORITY = [
  'uefa.champions', 'eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.europa', 'uefa.europa.conf', 'fifa.world',
  'uefa.euro', 'conmebol.america', 'caf.nations', 'fifa.worldq.uefa', 'uefa.nations', 'conmebol.libertadores',
  'por.1', 'ned.1', 'tur.1', 'bel.1', 'sco.1', 'ksa.1', 'usa.1', 'mex.1', 'bra.1', 'arg.1', 'fifa.friendly',
];
const sortOrderOf = (slug) => (PRIORITY.includes(slug) ? 10 + PRIORITY.indexOf(slug) : 100);

async function get(path) {
  const res = await fetch(`${BASE}/${path}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`ESPN ${res.status} ${path}`);
  return res.json();
}

function mapStatus(type) {
  const name = type.name || '';
  if (name.includes('POSTPONED')) return 'postponed';
  if (name.includes('CANCELED') || name.includes('ABANDONED')) return 'cancelled';
  if (name === 'STATUS_HALFTIME') return 'halftime';
  if (type.state === 'in') return 'live';
  if (type.state === 'post') return 'finished';
  return 'scheduled';
}

function mapEvent(ev, leagueSlug, leagueInfo) {
  const c = ev.competitions[0];
  const home = c.competitors.find((x) => x.homeAway === 'home');
  const away = c.competitors.find((x) => x.homeAway === 'away');
  const status = mapStatus(ev.status.type);
  const started = status !== 'scheduled' && status !== 'postponed' && status !== 'cancelled';

  let marketProbs = null;
  const o = Array.isArray(c.odds) ? c.odds.find(Boolean) : null;
  if (o && o.moneyline) {
    const pick = (side) => (o.moneyline[side] && (o.moneyline[side].close || o.moneyline[side].open) || {}).odds;
    const ph = americanToProb(pick('home'));
    const pd = americanToProb(pick('draw'));
    const pa = americanToProb(pick('away'));
    if (ph && pd && pa) marketProbs = { home: ph, draw: pd, away: pa };
  }

  const team = (t) => ({ externalId: t.team.id, name: t.team.displayName, logo: t.team.logo || null });
  return {
    externalId: ev.id,
    league: {
      externalId: leagueSlug, name: leagueInfo.name, country: countryOf(leagueSlug), logo: leagueInfo.logo,
      sortOrder: sortOrderOf(leagueSlug),
    },
    home: team(home),
    away: team(away),
    startTime: new Date(ev.date),
    status,
    minute: started ? parseInt(ev.status.displayClock, 10) || null : null,
    homeScore: started ? Number(home.score) : null,
    awayScore: started ? Number(away.score) : null,
    marketProbs,
  };
}

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const ym = (d) => d.toISOString().slice(0, 7).replace(/-/g, '');

// Récupère plusieurs tableaux en parallèle ; un échec n'interrompt pas les autres
async function fetchMany(jobs, label) {
  const results = await Promise.all(jobs.map(([slug, d]) => fetchScoreboard(slug, d).catch((err) => {
    console.warn(`[espn] ${label}`, slug, err.message);
    return [];
  })));
  return results.flat();
}

async function fetchScoreboard(slug, dates) {
  const data = await get(`${slug}/scoreboard${dates ? `?dates=${dates}` : ''}`);
  const lg = (data.leagues && data.leagues[0]) || {};
  const leagueInfo = { name: lg.name || slug, logo: lg.logos && lg.logos[0] ? lg.logos[0].href : null };
  return (data.events || []).map((ev) => mapEvent(ev, slug, leagueInfo));
}

// ---- Mode « toutes les compétitions » (LEAGUES=all) : un seul flux pour tous les matchs du jour
const CORE = 'https://sports.core.api.espn.com/v2/sports/soccer/leagues';
let catalog = { at: 0, byId: new Map() };
let catalogLoading = null;

// Catalogue ESPN (≈ 220 compétitions) : id numérique -> code, nom, logo. Rechargé une fois par jour.
async function loadCatalog() {
  if (catalog.byId.size && Date.now() - catalog.at < 24 * 3600 * 1000) return catalog.byId;
  if (!catalogLoading) {
    catalogLoading = (async () => {
      const list = await fetch(`${CORE}?limit=1000`).then((r) => r.json());
      const refs = (list.items || []).map((i) => i.$ref.replace('http://', 'https://'));
      const byId = new Map();
      for (let i = 0; i < refs.length; i += 10) {
        const chunk = await Promise.all(refs.slice(i, i + 10).map((u) => fetch(u).then((r) => r.json()).catch(() => null)));
        for (const l of chunk) {
          if (l && l.id && l.slug) byId.set(String(l.id), { slug: l.slug, name: l.name, logo: l.logos && l.logos[0] ? l.logos[0].href : null });
        }
      }
      catalog = { at: Date.now(), byId };
      console.log(`[espn] catalogue : ${byId.size} compétitions`);
      return byId;
    })().finally(() => { catalogLoading = null; });
  }
  return catalogLoading;
}

async function fetchAllDay(dates) {
  const byId = await loadCatalog();
  const data = await get(`all/scoreboard?limit=1000${dates ? `&dates=${dates}` : ''}`);
  const out = [];
  for (const ev of data.events || []) {
    const leagueId = (String(ev.uid).match(/~l:(\d+)/) || [])[1];
    const lg = byId.get(leagueId);
    // Compétition absente du catalogue : code technique stable, nom générique
    const slug = lg ? lg.slug : `espn-${leagueId}`;
    const info = lg ? { name: lg.name, logo: lg.logo } : { name: (ev.season && ev.season.slug) || `Compétition ${leagueId}`, logo: null };
    try {
      out.push(mapEvent(ev, slug, info));
    } catch {
      /* événement incomplet (équipes manquantes) : ignoré */
    }
  }
  return out;
}

async function fetchAllDays(dates, label) {
  const results = await Promise.all(dates.map((d) => fetchAllDay(d).catch((err) => {
    console.warn(`[espn] ${label}`, d, err.message);
    return [];
  })));
  return results.flat();
}

const allMode = (leagues) => !leagues.length || leagues.includes('all');
const dayOffset = (n) => new Date(Date.now() + n * 86400000);

// ---- Statistiques live (endpoint summary) : stats d'équipe + actions commentées avec position sur le terrain
const STAT_KEYS = {
  possessionPct: 'possession', totalShots: 'shots', shotsOnTarget: 'shotsOnTarget', wonCorners: 'corners',
  foulsCommitted: 'fouls', yellowCards: 'yellow', redCards: 'red', offsides: 'offsides', saves: 'saves',
};

// Type ESPN -> type interne (null = ignoré)
function eventType(t) {
  if (!t) return null;
  if (t.includes('own-goal')) return 'ownGoal';
  if (t.includes('goal') || t.includes('penalty---scored')) return 'goal';
  if (t.includes('penalty')) return 'penalty';
  if (t.includes('red') || t.includes('yellow-red')) return 'red';
  if (t.includes('yellow')) return 'yellow';
  if (t.includes('corner')) return 'corner';
  if (t.includes('shot-on') || t.includes('save')) return 'shotOn';
  if (t.includes('shot-off') || t.includes('hit-woodwork')) return 'shotOff';
  if (t.includes('blocked')) return 'shotBlocked';
  if (t.includes('offside')) return 'offside';
  if (t.includes('foul') || t.includes('handball')) return 'foul';
  if (t.includes('free-kick')) return 'freeKick';
  if (t.includes('substitution')) return 'sub';
  if (t === 'kickoff' || t.includes('start-2nd-half')) return 'kickoff';
  if (t === 'halftime') return 'halftime';
  return null;
}

const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
const hex = (c) => (c && /^[0-9a-f]{6}$/i.test(c) ? `#${c.toLowerCase()}` : null);

function parseSummary(data) {
  const teams = (data.boxscore && data.boxscore.teams) || [];
  const side = (homeAway) => teams.find((t) => t.homeAway === homeAway);
  const statsOf = (t) => {
    const out = {};
    for (const st of (t && t.statistics) || []) if (STAT_KEYS[st.name]) out[STAT_KEYS[st.name]] = num(st.displayValue);
    return out;
  };
  const home = side('home');
  const away = side('away');
  const names = { home: home && home.team.displayName, away: away && away.team.displayName };
  const teamSide = (team) => {
    if (!team) return null;
    if (team.id && home && String(team.id) === String(home.team.id)) return 'home';
    if (team.id && away && String(team.id) === String(away.team.id)) return 'away';
    if (team.displayName === names.home) return 'home';
    if (team.displayName === names.away) return 'away';
    return null;
  };

  // Positions x/y (0-100) exprimées dans le sens d'attaque de l'équipe de l'événement (but adverse en x = 100)
  const events = [];
  const seen = new Set();
  for (const c of data.commentary || []) {
    const play = c.play;
    let type = eventType(play && play.type && play.type.type);
    if (!type || seen.has(play.id)) continue; // une faute apparaît deux fois (faute + coup franc obtenu)
    seen.add(play.id);
    let evSide = teamSide(play.team);
    let x = num(play.fieldPositionX);
    let y = num(play.fieldPositionY);
    if (type === 'foul') {
      // Faute de l'équipe A = coup franc pour l'équipe B, vu depuis le sens d'attaque de B
      type = 'freeKick';
      evSide = evSide === 'home' ? 'away' : evSide === 'away' ? 'home' : null;
      if (x !== null) x = 100 - x;
      if (y !== null) y = 100 - y;
    }
    events.push({
      type,
      side: evSide,
      minute: parseInt((play.clock && play.clock.displayValue) || (c.time && c.time.displayValue), 10) || null,
      text: play.text || c.text || null,
      x,
      y,
    });
  }
  const hs = statsOf(home);
  const as = statsOf(away);
  // Coups francs obtenus = fautes commises par l'adversaire
  if (as.fouls !== undefined) hs.freeKicks = as.fouls;
  if (hs.fouls !== undefined) as.freeKicks = hs.fouls;
  return {
    stats: { home: hs, away: as },
    events: events.slice(-40),
    colors: { home: hex(home && home.team.color), away: hex(away && away.team.color) },
  };
}

module.exports = {
  name: 'espn',

  // match : { externalId, leagueExternalId } -> { stats, events, colors }
  async fetchStats(match) {
    // Compétition hors catalogue : l'endpoint « all » fonctionne aussi
    const slug = String(match.leagueExternalId).startsWith('espn-') ? 'all' : match.leagueExternalId;
    return parseSummary(await get(`${slug}/summary?event=${match.externalId}`));
  },

  // Matchs du mois courant et du mois suivant
  // Toutes les compétitions : veille + 8 prochains jours ; sinon mois courant et suivant des ligues listées
  async fetchFixtures(leagues) {
    if (allMode(leagues)) return fetchAllDays(Array.from({ length: 9 }, (_, i) => ymd(dayOffset(i - 1))), 'fixtures');
    const now = new Date();
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return fetchMany(leagues.flatMap((slug) => [[slug, ym(now)], [slug, ym(next)]]), 'fixtures');
  },

  // Scores du jour (et de la veille pour les matchs à cheval sur minuit UTC)
  async fetchLive(leagues) {
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    if (allMode(leagues)) return fetchAllDays([ymd(yesterday), ymd(today)], 'live');
    return fetchMany(leagues.flatMap((slug) => [[slug, ymd(yesterday)], [slug, ymd(today)]]), 'live');
  },
};

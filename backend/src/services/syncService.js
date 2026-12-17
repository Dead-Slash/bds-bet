const env = require('../config/env');
const { query } = require('../config/db');
const { getProvider } = require('../providers');
const oddsEngine = require('./oddsEngine');
const matchService = require('./matchService');
const settlementService = require('./settlementService');
const realtime = require('../realtime');
const statsService = require('./statsService');

const cache = { leagues: new Map(), teams: new Map() };

async function upsertLeague(provider, l) {
  const key = `${provider}:${l.externalId}`;
  if (cache.leagues.has(key)) return cache.leagues.get(key);
  const res = await query(
    `INSERT INTO leagues (provider, external_id, name, country, logo, sort_order) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id), name = VALUES(name), logo = COALESCE(VALUES(logo), logo),
       country = COALESCE(VALUES(country), country),
       sort_order = IF(sort_order = 100, VALUES(sort_order), sort_order)`,
    [provider, l.externalId, l.name, l.country, l.logo, l.sortOrder || 100]
  );
  cache.leagues.set(key, res.insertId);
  return res.insertId;
}

async function upsertTeam(provider, t) {
  const key = `${provider}:${t.externalId}`;
  if (cache.teams.has(key)) return cache.teams.get(key);
  const res = await query(
    `INSERT INTO teams (provider, external_id, name, logo) VALUES (?,?,?,?)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id), name = VALUES(name), logo = COALESCE(VALUES(logo), logo)`,
    [provider, t.externalId, t.name, t.logo]
  );
  cache.teams.set(key, res.insertId);
  return res.insertId;
}

/**
 * Insère/met à jour un match et renvoie { id, previous, current } pour détecter les changements.
 */
async function upsertMatch(provider, f) {
  const leagueId = await upsertLeague(provider, f.league);
  const homeId = await upsertTeam(provider, f.home);
  const awayId = await upsertTeam(provider, f.away);
  const [prev] = await query('SELECT * FROM matches WHERE provider = ? AND external_id = ?', [provider, f.externalId]);

  // Un match déjà réglé n'est plus modifié (protège les résultats payés)
  if (prev && prev.settled) return { id: prev.id, previous: prev, changed: false, settled: true };

  let lambdas = null;
  if (f.marketProbs && f.status === 'scheduled') {
    const fit = oddsEngine.fitLambdas(f.marketProbs.home, f.marketProbs.draw, f.marketProbs.away);
    lambdas = { lh: fit.lh, la: fit.la };
  } else if (!prev || prev.lambda_home === null) {
    const [home] = await query('SELECT attack, defense FROM teams WHERE id = ?', [homeId]);
    const [away] = await query('SELECT attack, defense FROM teams WHERE id = ?', [awayId]);
    const l = oddsEngine.lambdasFromStrength(home, away);
    lambdas = { lh: Math.round(l.lh * 100) / 100, la: Math.round(l.la * 100) / 100 };
  }

  const data = {
    league_id: leagueId, home_team_id: homeId, away_team_id: awayId, start_time: f.startTime,
    status: f.status, minute: f.minute, home_score: f.homeScore, away_score: f.awayScore,
  };
  if (lambdas) Object.assign(data, { lambda_home: lambdas.lh, lambda_away: lambdas.la });
  // Match coté par un vrai bookmaker (au moins une fois) : sert au réglage require_real_odds
  if (f.marketProbs) data.real_odds = 1;

  let id;
  if (prev) {
    const same = (k) => (data[k] instanceof Date
      ? prev[k] && new Date(prev[k]).getTime() === data[k].getTime()
      : (prev[k] === null ? null : typeof data[k] === 'number' ? Number(prev[k]) : prev[k]) === (data[k] ?? null));
    if (!Object.keys(data).every(same)) await query('UPDATE matches SET ? WHERE id = ?', [data, prev.id]);
    id = prev.id;
  } else {
    const res = await query('INSERT INTO matches SET ?', [{ provider, external_id: f.externalId, ...data }]);
    id = res.insertId;
  }
  const changed = !prev || prev.status !== f.status || prev.minute !== f.minute
    || prev.home_score !== f.homeScore || prev.away_score !== f.awayScore;
  const goal = prev && prev.home_score !== null
    && (f.homeScore > prev.home_score || f.awayScore > prev.away_score);
  const lambdasChanged = !!lambdas && (!prev || Number(prev.lambda_home) !== lambdas.lh || Number(prev.lambda_away) !== lambdas.la);
  return { id, previous: prev, changed, lambdasChanged, goal, status: f.status };
}

/** Synchronisation du calendrier + cotes pré-match (toutes les 10 min) */
async function syncFixtures() {
  const provider = getProvider();
  const fixtures = await provider.fetchFixtures(env.leagues);
  let count = 0;
  for (const f of fixtures) {
    const r = await upsertMatch(provider.name, f);
    count++;
    if (r.settled) continue;
    if (['finished', 'cancelled', 'postponed'].includes(f.status)) {
      // Les matchs passés importés sans marché sont simplement marqués réglés
      if (r.previous) await matchService.refreshOdds(r.id);
      await settlementService.settleMatch(r.id);
    } else if (r.changed || r.lambdasChanged) {
      await matchService.refreshOdds(r.id);
    }
  }
  await updateTeamStrengths();
  console.log(`[sync] ${count} matchs synchronisés (${provider.name})`);
  return count;
}

/** Synchronisation live (toutes les 30 s) : scores, minute, cotes live, règlement */
async function syncLive() {
  const provider = getProvider();
  // Économise les quotas : rien à faire s'il n'y a pas de match en cours ou imminent
  const [{ n }] = await query(
    `SELECT COUNT(*) AS n FROM matches WHERE settled = 0 AND (status IN ('live','halftime')
       OR (status = 'scheduled' AND start_time BETWEEN UTC_TIMESTAMP() - INTERVAL 3 HOUR AND UTC_TIMESTAMP() + INTERVAL 10 MINUTE))`
  );
  if (!n && provider.name !== 'mock') return 0;

  const fixtures = await provider.fetchLive(env.leagues);
  const updates = [];
  for (const f of fixtures) {
    const r = await upsertMatch(provider.name, f);
    if (!r.changed) continue;
    if (r.goal) await matchService.suspendLive(r.id, 20);
    else if (matchService.LIVE_STATUSES.includes(r.status) || r.status === 'scheduled') await matchService.refreshOdds(r.id);
    if (['finished', 'cancelled', 'postponed'].includes(r.status)) {
      await matchService.refreshOdds(r.id); // ferme les marchés avant règlement
      await settlementService.settleMatch(r.id);
    }
    updates.push(r.id);
  }
  // Ferme les marchés pré-match des matchs dont l'heure de début est passée
  const started = await query(
    `SELECT m.id FROM matches m JOIN markets mk ON mk.match_id = m.id
     WHERE m.status = 'scheduled' AND m.start_time <= UTC_TIMESTAMP() AND mk.status = 'open' GROUP BY m.id`
  );
  for (const s of started) await matchService.refreshOdds(s.id);

  if (updates.length) {
    const rows = await query(`${matchService.MATCH_SELECT} WHERE m.id IN (?)`, [updates]);
    realtime.emitMatches(rows.map(matchService.formatMatch));
  }
  await statsService.syncLiveStats().catch((err) => console.warn('[stats]', err.message));
  return updates.length;
}

/**
 * Recalcule la force attaque/défense des équipes à partir des 30 derniers jours de résultats,
 * lissée vers 1 (moyenne) pour les équipes ayant peu de matchs.
 */
async function updateTeamStrengths() {
  const rows = await query(
    `SELECT home_team_id, away_team_id, home_score, away_score FROM matches
     WHERE status = 'finished' AND start_time > UTC_TIMESTAMP() - INTERVAL 60 DAY`
  );
  if (rows.length < 5) return;
  const stats = new Map();
  let goals = 0;
  const get = (id) => {
    if (!stats.has(id)) stats.set(id, { scored: 0, conceded: 0, n: 0 });
    return stats.get(id);
  };
  for (const r of rows) {
    const h = get(r.home_team_id);
    const a = get(r.away_team_id);
    h.scored += r.home_score; h.conceded += r.away_score; h.n++;
    a.scored += r.away_score; a.conceded += r.home_score; a.n++;
    goals += r.home_score + r.away_score;
  }
  const avg = goals / (rows.length * 2) || 1.3;
  for (const [teamId, s] of stats) {
    const w = s.n / (s.n + 5);
    const attack = 1 + w * (s.scored / s.n / avg - 1);
    const defense = 1 + w * (s.conceded / s.n / avg - 1);
    await query('UPDATE teams SET attack = ?, defense = ? WHERE id = ?', [
      Math.max(0.3, Math.min(3, attack)).toFixed(3), Math.max(0.3, Math.min(3, defense)).toFixed(3), teamId,
    ]);
  }
}

module.exports = { syncFixtures, syncLive, updateTeamStrengths };

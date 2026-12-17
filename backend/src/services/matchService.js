const { query, withTransaction } = require('../config/db');
const { notFound } = require('../utils/errors');
const settingsService = require('./settingsService');
const oddsEngine = require('./oddsEngine');
const realtime = require('../realtime');

const LIVE_STATUSES = ['live', 'halftime'];
// Suspension temporaire des marchés live après un but (matchId -> timestamp de fin)
const liveSuspendUntil = new Map();

const MATCH_SELECT = `
  SELECT m.id, m.league_id, m.start_time, m.status, m.minute, m.home_score, m.away_score, m.betting_open, m.settled,
         m.lambda_home, m.lambda_away,
         l.name AS league_name, l.country AS league_country, l.logo AS league_logo, l.sort_order AS league_sort,
         ht.id AS home_id, ht.name AS home_name, ht.logo AS home_logo,
         at.id AS away_id, at.name AS away_name, at.logo AS away_logo
  FROM matches m
  JOIN leagues l ON l.id = m.league_id
  JOIN teams ht ON ht.id = m.home_team_id
  JOIN teams at ON at.id = m.away_team_id`;

function formatMatch(r) {
  return {
    id: r.id,
    startTime: r.start_time,
    status: r.status,
    minute: r.minute,
    score: r.home_score === null ? null : { home: r.home_score, away: r.away_score },
    bettingOpen: !!r.betting_open,
    settled: !!r.settled,
    league: { id: r.league_id, name: r.league_name, country: r.league_country, logo: r.league_logo, sortOrder: r.league_sort },
    home: { id: r.home_id, name: r.home_name, logo: r.home_logo },
    away: { id: r.away_id, name: r.away_name, logo: r.away_logo },
    lambdas: r.lambda_home === null ? null : { home: r.lambda_home, away: r.lambda_away },
  };
}

async function loadMarkets(matchIds) {
  if (!matchIds.length) return new Map();
  const rows = await query(
    `SELECT mk.id AS market_id, mk.match_id, mk.type, mk.line, mk.status, mk.locked,
            o.id AS odd_id, o.selection, o.value, o.manual_override, o.result
     FROM markets mk JOIN odds o ON o.market_id = mk.id
     WHERE mk.match_id IN (?) ORDER BY mk.id, o.id`,
    [matchIds]
  );
  const byMatch = new Map();
  for (const r of rows) {
    if (!byMatch.has(r.match_id)) byMatch.set(r.match_id, new Map());
    const markets = byMatch.get(r.match_id);
    if (!markets.has(r.market_id)) {
      markets.set(r.market_id, {
        id: r.market_id, type: r.type, line: Number(r.line), status: r.status, locked: !!r.locked, odds: [],
      });
    }
    markets.get(r.market_id).odds.push({
      id: r.odd_id, selection: r.selection, value: Number(r.value), manual: !!r.manual_override, result: r.result,
    });
  }
  const out = new Map();
  for (const [mid, markets] of byMatch) out.set(mid, [...markets.values()]);
  return out;
}

/**
 * Liste des matchs pour l'espace joueur / admin.
 * type: upcoming | live | results | all
 */
async function listMatches({ type = 'upcoming', leagueId, date, from, to, search, includeInactive = false, limit = 200 }) {
  const where = [];
  const params = [];
  if (!includeInactive) where.push('l.active = 1');
  if (type === 'upcoming') where.push("m.status = 'scheduled' AND m.start_time > UTC_TIMESTAMP()");
  else if (type === 'live') where.push("m.status IN ('live','halftime')");
  else if (type === 'results') where.push("m.status IN ('finished','cancelled','postponed')");
  if (leagueId) { where.push('m.league_id = ?'); params.push(leagueId); }
  if (date) { where.push('DATE(m.start_time) = ?'); params.push(date); }
  // Plage horaire (jour local du joueur, envoyé en ISO)
  if (from) { where.push('m.start_time >= ?'); params.push(new Date(from)); }
  if (to) { where.push('m.start_time < ?'); params.push(new Date(to)); }
  if (search) {
    where.push('(ht.name LIKE ? OR at.name LIKE ? OR l.name LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const order = type === 'results' ? 'm.start_time DESC' : 'm.start_time ASC';
  const rows = await query(
    `${MATCH_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${order}, m.id LIMIT ?`,
    [...params, limit]
  );
  const markets = await loadMarkets(rows.map((r) => r.id));
  return rows.map((r) => {
    const all = markets.get(r.id) || [];
    return {
      ...formatMatch(r),
      mainMarket: all.find((mk) => mk.type === '1x2') || null,
      // Colonnes DC et O/U du tableau des matchs
      dcMarket: all.find((mk) => mk.type === 'double_chance') || null,
      ouMarket: all.find((mk) => mk.type === 'over_under' && mk.line === 2.5) || null,
      marketsCount: all.length,
    };
  });
}

async function getMatch(id) {
  const [row] = await query(`${MATCH_SELECT} WHERE m.id = ?`, [id]);
  if (!row) throw notFound('MATCH_NOT_FOUND');
  const markets = await loadMarkets([id]);
  return { ...formatMatch(row), markets: markets.get(id) || [] };
}

async function listLeagues({ includeInactive = false } = {}) {
  return query(
    `SELECT l.*, (SELECT COUNT(*) FROM matches m WHERE m.league_id = l.id AND
       ((m.status = 'scheduled' AND m.start_time > UTC_TIMESTAMP()) OR m.status IN ('live','halftime'))) AS matches_count
     FROM leagues l ${includeInactive ? '' : 'WHERE l.active = 1'} ORDER BY l.sort_order, l.name`
  );
}

// Détermine si les paris doivent être ouverts pour ce match à cet instant
function marketsShouldBeOpen(match, settings = {}) {
  if (!match.betting_open) return false;
  // Réglage superadmin : n'ouvrir que les matchs cotés par un vrai bookmaker (désactivé par défaut)
  if (settings.require_real_odds && !match.real_odds) return false;
  if (LIVE_STATUSES.includes(match.status)) {
    const until = liveSuspendUntil.get(match.id);
    return !(until && until > Date.now());
  }
  return match.status === 'scheduled' && new Date(match.start_time).getTime() > Date.now();
}

/**
 * (Re)calcule et enregistre les cotes d'un match, puis les diffuse en temps réel.
 * Les cotes modifiées manuellement (manual_override) et les marchés verrouillés sont préservés.
 */
async function refreshOdds(matchId) {
  const [m] = await query('SELECT * FROM matches WHERE id = ?', [matchId]);
  if (!m || m.settled || m.lambda_home === null) return;
  const settings = await settingsService.getAll();
  const margin = settings.odds_margin;
  const live = LIVE_STATUSES.includes(m.status);
  const generated = oddsEngine.buildMarkets({
    lh: Number(m.lambda_home), la: Number(m.lambda_away), live,
    minute: m.minute || (m.status === 'halftime' ? 45 : 0),
    homeScore: m.home_score || 0, awayScore: m.away_score || 0, margin,
  });
  const open = marketsShouldBeOpen(m, settings);

  await withTransaction(async (conn) => {
    const [existing] = await conn.query('SELECT id, type, line, status, locked FROM markets WHERE match_id = ?', [matchId]);
    const byKey = new Map(existing.map((e) => [`${e.type}|${Number(e.line)}`, e]));
    const openIds = [];
    const suspendedIds = [];
    const oddRows = [];

    for (const mk of generated) {
      let market = byKey.get(`${mk.type}|${mk.line}`);
      if (!market) {
        const [ins] = await conn.query(
          "INSERT INTO markets (match_id, type, line, status) VALUES (?,?,?, 'suspended')",
          [matchId, mk.type, mk.line]
        );
        market = { id: ins.insertId, status: 'suspended', locked: 0 };
      }
      if (market.status === 'settled') continue;

      // Une cote nulle (issue quasi certaine) conserve l'ancienne valeur et suspend le marché
      const complete = Object.values(mk.odds).every((v) => v !== null);
      for (const [selection, value] of Object.entries(mk.odds)) {
        if (value !== null) oddRows.push([market.id, selection, value]);
      }
      (open && complete && !market.locked ? openIds : suspendedIds).push(market.id);
    }

    if (oddRows.length) {
      await conn.query(
        `INSERT INTO odds (market_id, selection, value) VALUES ?
         ON DUPLICATE KEY UPDATE value = IF(manual_override = 1, value, VALUES(value))`,
        [oddRows]
      );
    }
    if (openIds.length) await conn.query("UPDATE markets SET status = 'open' WHERE id IN (?)", [openIds]);
    if (suspendedIds.length) await conn.query("UPDATE markets SET status = 'suspended' WHERE id IN (?)", [suspendedIds]);
  });

  const markets = (await loadMarkets([matchId])).get(matchId) || [];
  realtime.emitOdds(matchId, markets);
}

// Recalcule l'ouverture des marchés de tous les matchs à venir / en cours (changement de réglage)
async function refreshAllOpen() {
  const rows = await query("SELECT id FROM matches WHERE settled = 0 AND status IN ('scheduled','live','halftime')");
  for (const r of rows) await refreshOdds(r.id);
  return rows.length;
}

// Suspend tous les marchés d'un match (ex : but marqué) pendant `seconds`
async function suspendLive(matchId, seconds = 20) {
  liveSuspendUntil.set(matchId, Date.now() + seconds * 1000);
  await query("UPDATE markets SET status = 'suspended' WHERE match_id = ? AND status = 'open'", [matchId]);
  const markets = (await loadMarkets([matchId])).get(matchId) || [];
  realtime.emitOdds(matchId, markets);
  setTimeout(() => refreshOdds(matchId).catch((e) => console.error('refreshOdds', e.message)), seconds * 1000 + 500);
}

// ---- Actions du superadmin
async function setOddManual(oddId, value) {
  const [o] = await query('SELECT o.id, mk.match_id FROM odds o JOIN markets mk ON mk.id = o.market_id WHERE o.id = ?', [oddId]);
  if (!o) throw notFound('ODD_NOT_FOUND');
  if (value === null) await query('UPDATE odds SET manual_override = 0 WHERE id = ?', [oddId]);
  else await query('UPDATE odds SET value = ?, manual_override = 1 WHERE id = ?', [value, oddId]);
  await refreshOdds(o.match_id);
  return getMatch(o.match_id);
}

async function setMarketLocked(marketId, locked) {
  const [mk] = await query('SELECT match_id FROM markets WHERE id = ?', [marketId]);
  if (!mk) throw notFound('MARKET_NOT_FOUND');
  await query('UPDATE markets SET locked = ? WHERE id = ?', [locked ? 1 : 0, marketId]);
  await refreshOdds(mk.match_id);
  return getMatch(mk.match_id);
}

async function setMatchBetting(matchId, open) {
  await query('UPDATE matches SET betting_open = ? WHERE id = ?', [open ? 1 : 0, matchId]);
  await refreshOdds(matchId);
  return getMatch(matchId);
}

async function setLeagueActive(leagueId, active, sortOrder) {
  const fields = { active: active ? 1 : 0 };
  if (sortOrder !== undefined) fields.sort_order = sortOrder;
  await query('UPDATE leagues SET ? WHERE id = ?', [fields, leagueId]);
  const [l] = await query('SELECT * FROM leagues WHERE id = ?', [leagueId]);
  return l;
}

module.exports = {
  listMatches, getMatch, listLeagues, refreshOdds, refreshAllOpen, suspendLive, loadMarkets, formatMatch, MATCH_SELECT,
  setOddManual, setMarketLocked, setMatchBetting, setLeagueActive, LIVE_STATUSES,
};

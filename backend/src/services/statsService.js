// Statistiques live des matchs (widget « Live Info ») : récupérées auprès du fournisseur pendant les matchs
const { query } = require('../config/db');
const { getProvider } = require('../providers');
const realtime = require('../realtime');

const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const STALE_MS = 45 * 1000;
const inflight = new Map();

function format(row) {
  return {
    matchId: row.match_id,
    stats: parseJson(row.stats),
    events: parseJson(row.events),
    colors: { home: row.home_color, away: row.away_color },
    updatedAt: row.updated_at,
  };
}

async function get(matchId) {
  const [row] = await query('SELECT * FROM match_stats WHERE match_id = ?', [matchId]);
  return row ? format(row) : null;
}

async function save(matchId, data) {
  await query(
    `INSERT INTO match_stats (match_id, stats, events, home_color, away_color) VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE stats = VALUES(stats), events = VALUES(events),
       home_color = COALESCE(VALUES(home_color), home_color), away_color = COALESCE(VALUES(away_color), away_color),
       updated_at = UTC_TIMESTAMP()`,
    [matchId, JSON.stringify(data.stats), JSON.stringify(data.events), data.colors.home, data.colors.away]
  );
}

// Interroge le fournisseur pour un match (une seule requête à la fois par match)
function fetchOne(row) {
  if (inflight.has(row.id)) return inflight.get(row.id);
  const provider = getProvider();
  const p = (async () => {
    const data = await provider.fetchStats({ externalId: row.external_id, leagueExternalId: row.league_external_id });
    await save(row.id, data);
    const fresh = await get(row.id);
    realtime.emitStats(row.id, fresh);
    return fresh;
  })().finally(() => inflight.delete(row.id));
  inflight.set(row.id, p);
  return p;
}

const LIVE_ROWS = `SELECT m.id, m.external_id, l.external_id AS league_external_id FROM matches m JOIN leagues l ON l.id = m.league_id
  WHERE m.provider = ? AND m.status IN ('live','halftime')`;

/** Stats d'un match ; récupérées à la demande si le match est en cours et les données absentes ou anciennes */
async function getFresh(matchId) {
  const current = await get(matchId);
  const provider = getProvider();
  if (typeof provider.fetchStats !== 'function') return current;
  if (current && Date.now() - new Date(current.updatedAt).getTime() < STALE_MS) return current;
  const [row] = await query(`${LIVE_ROWS} AND m.id = ?`, [provider.name, matchId]);
  if (!row) return current;
  try {
    return await fetchOne(row);
  } catch (err) {
    console.warn('[stats]', matchId, err.message);
    return current;
  }
}

/**
 * Met à jour les stats des matchs en cours (synchro live toutes les 30 s).
 * Seuls les matchs regardés (Live Info ouvert) sont interrogés : avec toutes les compétitions,
 * des dizaines de matchs peuvent être en direct en même temps.
 */
async function syncLiveStats({ all = false } = {}) {
  const provider = getProvider();
  if (typeof provider.fetchStats !== 'function') return 0;
  const watched = realtime.watchedMatchIds();
  const rows = (await query(LIVE_ROWS, [provider.name])).filter((r) => all || watched.has(r.id));
  let n = 0;
  for (const r of rows) {
    try {
      await fetchOne(r);
      n++;
    } catch (err) {
      console.warn('[stats]', r.id, err.message);
    }
  }
  return n;
}

module.exports = { get, getFresh, save, syncLiveStats };

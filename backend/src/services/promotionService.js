/**
 * « Multi bet of the day » : combinés générés automatiquement chaque jour, avec une cote totale boostée.
 * Désactivés par défaut (promo_enabled = 0) ; le superadmin active et règle tout depuis les paramètres.
 */
const { query, withTransaction } = require('../config/db');
const settingsService = require('./settingsService');
const { badRequest } = require('../utils/errors');

const PROMO_TYPES = ['1x2', 'double_chance', 'over_under', 'btts'];
const utcDate = () => new Date().toISOString().slice(0, 10);
const round2 = (v) => Math.round(v * 100) / 100;

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Génère les combinés du jour (remplace ceux encore actifs aujourd'hui) */
async function generate() {
  const g = await settingsService.getAll();
  const rows = await query(
    `SELECT o.id AS odd_id, m.id AS match_id
     FROM odds o JOIN markets mk ON mk.id = o.market_id JOIN matches m ON m.id = mk.match_id JOIN leagues l ON l.id = m.league_id
     WHERE l.active = 1 AND m.betting_open = 1 AND m.status = 'scheduled'
       AND m.start_time > UTC_TIMESTAMP() + INTERVAL 30 MINUTE AND m.start_time < UTC_TIMESTAMP() + INTERVAL ? HOUR
       AND mk.status = 'open' AND mk.type IN (?) AND o.value BETWEEN ? AND ?`,
    [g.promo_horizon_hours, PROMO_TYPES, g.promo_min_odd, g.promo_max_odd]
  );
  const byMatch = new Map();
  for (const r of rows) {
    if (!byMatch.has(r.match_id)) byMatch.set(r.match_id, []);
    byMatch.get(r.match_id).push(r.odd_id);
  }
  const legs = Math.max(1, g.promo_legs);
  let pool = shuffle([...byMatch.keys()]);
  const combos = [];
  for (let i = 0; i < g.promo_count; i++) {
    // Matchs différents d'un combiné à l'autre tant que possible
    if (pool.length < legs) pool = shuffle([...byMatch.keys()]);
    if (pool.length < legs) break;
    const matches = pool.splice(0, legs);
    combos.push(matches.map((mid) => {
      const odds = byMatch.get(mid);
      return odds[Math.floor(Math.random() * odds.length)];
    }));
  }

  await withTransaction(async (conn) => {
    await conn.query("UPDATE promotions SET status = 'disabled' WHERE promo_date = ? AND status = 'active'", [utcDate()]);
    for (const oddIds of combos) {
      const [res] = await conn.query('INSERT INTO promotions (promo_date, boost_pct) VALUES (?, ?)', [utcDate(), g.promo_boost_pct]);
      for (const oddId of oddIds) {
        await conn.query('INSERT INTO promotion_selections (promotion_id, odd_id) VALUES (?, ?)', [res.insertId, oddId]);
      }
    }
  });
  return combos.length;
}

// Charge des combinés avec le détail de leurs sélections
async function load(where, params) {
  const promos = await query(`SELECT * FROM promotions WHERE ${where} ORDER BY id`, params);
  if (!promos.length) return [];
  const legs = await query(
    `SELECT ps.promotion_id, o.id AS odd_id, o.value, o.selection, mk.type, mk.line, mk.status AS market_status,
            m.id AS match_id, m.start_time, m.status AS match_status, m.betting_open,
            ht.name AS home_name, at.name AS away_name, l.name AS league_name
     FROM promotion_selections ps JOIN odds o ON o.id = ps.odd_id JOIN markets mk ON mk.id = o.market_id
     JOIN matches m ON m.id = mk.match_id JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id
     JOIN leagues l ON l.id = m.league_id
     WHERE ps.promotion_id IN (?) ORDER BY m.start_time`,
    [promos.map((p) => p.id)]
  );
  return promos.map((p) => {
    const mine = legs.filter((l) => l.promotion_id === p.id).map((l) => ({
      oddId: l.odd_id, odds: Number(l.value), selection: l.selection, marketType: l.type, marketLine: Number(l.line),
      open: l.market_status === 'open' && !!l.betting_open && l.match_status === 'scheduled' && new Date(l.start_time) > new Date(),
      match: { id: l.match_id, startTime: l.start_time, home: { name: l.home_name }, away: { name: l.away_name }, league: { name: l.league_name } },
    }));
    const totalOdds = round2(mine.reduce((acc, l) => acc * l.odds, 1));
    const boost = Number(p.boost_pct);
    return {
      id: p.id, date: p.promo_date, status: p.status, boostPct: boost, legs: mine,
      totalOdds, boostedOdds: round2(totalOdds * (1 + boost / 100)), open: mine.length > 0 && mine.every((l) => l.open),
    };
  });
}

let generating = null;

/** Combinés proposés aux joueurs : uniquement si activés, du jour, et toutes les sélections encore ouvertes */
async function listPublic() {
  const g = await settingsService.getAll();
  if (!g.promo_enabled) return { enabled: false, maxStake: g.promo_max_stake, items: [] };
  let items = await load("promo_date = ? AND status = 'active'", [utcDate()]);
  if (!items.length) {
    // Première visite du jour : génération à la demande (une seule à la fois)
    generating = generating || generate().finally(() => { generating = null; });
    await generating;
    items = await load("promo_date = ? AND status = 'active'", [utcDate()]);
  }
  return { enabled: true, maxStake: g.promo_max_stake, items: items.filter((p) => p.open) };
}

async function listAdmin(date = utcDate()) {
  const items = await load('promo_date = ?', [date]);
  if (!items.length) return items;
  const stats = await query(
    'SELECT promotion_id, COUNT(*) AS bets, COALESCE(SUM(stake),0) AS stake, COALESCE(SUM(payout),0) AS payout FROM bets WHERE promotion_id IN (?) GROUP BY promotion_id',
    [items.map((p) => p.id)]
  );
  return items.map((p) => ({ ...p, bets: stats.find((s) => s.promotion_id === p.id) || { bets: 0, stake: 0, payout: 0 } }));
}

async function setStatus(id, status) {
  await query('UPDATE promotions SET status = ? WHERE id = ?', [status, id]);
}

/**
 * Vérifie qu'un pari correspond exactement à un combiné du jour actif ; renvoie le boost (%) à appliquer.
 */
async function boostFor(promotionId, oddIds, stake) {
  const g = await settingsService.getAll();
  if (!g.promo_enabled) throw badRequest('PROMO_UNAVAILABLE', 'Promotion indisponible');
  const [p] = await load("id = ? AND status = 'active' AND promo_date = ?", [promotionId, utcDate()]);
  if (!p) throw badRequest('PROMO_UNAVAILABLE', 'Promotion indisponible');
  const expected = new Set(p.legs.map((l) => l.oddId));
  if (expected.size !== oddIds.length || !oddIds.every((id) => expected.has(id))) {
    throw badRequest('PROMO_SELECTIONS', 'Le combiné boosté ne peut pas être modifié');
  }
  if (stake > g.promo_max_stake) throw badRequest('STAKE_TOO_HIGH', null, { max: g.promo_max_stake });
  return p.boostPct;
}

module.exports = { generate, listPublic, listAdmin, setStatus, boostFor };

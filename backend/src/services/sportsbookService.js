// Outils publics du sportsbook : vérificateur de ticket, coupons réservés, générateur de pari
const crypto = require('crypto');
const { query } = require('../config/db');
const { badRequest, notFound } = require('../utils/errors');
const settingsService = require('./settingsService');

const ODD_SELECT = `
  SELECT o.id AS odd_id, o.value, o.selection, mk.type, mk.line, mk.status AS market_status,
         m.id AS match_id, m.start_time, m.status AS match_status, m.minute, m.home_score, m.away_score, m.betting_open,
         ht.name AS home_name, at.name AS away_name, l.name AS league_name
  FROM odds o JOIN markets mk ON mk.id = o.market_id JOIN matches m ON m.id = mk.match_id
  JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id JOIN leagues l ON l.id = m.league_id`;

const isLive = (r) => r.match_status === 'live' || r.match_status === 'halftime';
const isOpen = (r) => r.market_status === 'open' && !!r.betting_open
  && (isLive(r) || (r.match_status === 'scheduled' && new Date(r.start_time) > new Date()));

// Même format que les sélections des combinés du jour (ajout direct au coupon côté client)
const leg = (r) => ({
  oddId: r.odd_id, odds: Number(r.value), selection: r.selection, marketType: r.type, marketLine: Number(r.line),
  open: isOpen(r), live: isLive(r),
  match: {
    id: r.match_id, startTime: r.start_time, status: r.match_status, minute: r.minute,
    home: { name: r.home_name }, away: { name: r.away_name }, league: { name: r.league_name },
  },
});

/** Vérificateur de ticket : statut et sélections, sans aucune information sur le joueur */
async function checkBet(code) {
  const [bet] = await query(
    'SELECT id, code, type, stake, total_odds, potential_win, payout, status, placed_at, settled_at, boost_pct FROM bets WHERE code = ?',
    [code.toUpperCase()]
  );
  if (!bet) throw notFound('BET_NOT_FOUND', 'Ticket introuvable');
  const selections = await query(
    `SELECT bs.selection, bs.odds_at_placement AS odds, bs.status, mk.type AS market_type, mk.line AS market_line,
            ht.name AS home_name, at.name AS away_name, m.start_time, m.status AS match_status, m.home_score, m.away_score
     FROM bet_selections bs JOIN markets mk ON mk.id = bs.market_id JOIN matches m ON m.id = bs.match_id
     JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id
     WHERE bs.bet_id = ? ORDER BY bs.id`,
    [bet.id]
  );
  delete bet.id;
  return { ...bet, selections };
}

// ---- Coupons réservés (« Booked bets »)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const bookingCode = () => [...crypto.randomBytes(8)].map((b) => ALPHABET[b % ALPHABET.length]).join('');

async function book(oddIds, promotionId = null) {
  const g = await settingsService.getAll();
  const ids = [...new Set(oddIds)];
  if (!ids.length || ids.length > g.max_selections) throw badRequest('TOO_MANY_SELECTIONS', null, { max: g.max_selections });
  const rows = await query(`${ODD_SELECT} WHERE o.id IN (?)`, [ids]);
  if (rows.length !== ids.length) throw notFound('ODD_NOT_FOUND');
  if (!rows.every(isOpen)) throw badRequest('MARKET_CLOSED', 'Marché fermé');
  const code = bookingCode();
  await query(
    'INSERT INTO booked_slips (code, odd_ids, promotion_id, expires_at) VALUES (?, ?, ?, UTC_TIMESTAMP() + INTERVAL 48 HOUR)',
    [code, JSON.stringify(ids), promotionId]
  );
  return { code };
}

async function loadBooking(code) {
  const [b] = await query('SELECT * FROM booked_slips WHERE code = ? AND expires_at > UTC_TIMESTAMP()', [code.toUpperCase()]);
  if (!b) throw notFound('BOOKING_NOT_FOUND', 'Coupon introuvable ou expiré');
  const ids = typeof b.odd_ids === 'string' ? JSON.parse(b.odd_ids) : b.odd_ids;
  const rows = await query(`${ODD_SELECT} WHERE o.id IN (?)`, [ids]);
  return { code: b.code, promotionId: b.promotion_id, selections: rows.map(leg) };
}

// ---- Générateur de pari : combiné dont la cote totale approche la cible
async function generateBet({ targetOdds, type = 'all', minOdd = 1.2, maxOdd = 10 }) {
  const g = await settingsService.getAll();
  const status = type === 'live' ? "m.status IN ('live','halftime')"
    : type === 'prematch' ? "m.status = 'scheduled' AND m.start_time > UTC_TIMESTAMP()"
      : "(m.status IN ('live','halftime') OR (m.status = 'scheduled' AND m.start_time > UTC_TIMESTAMP()))";
  const rows = await query(
    `${ODD_SELECT} WHERE l.active = 1 AND m.betting_open = 1 AND mk.status = 'open' AND ${status}
       AND o.value BETWEEN ? AND ? AND o.value >= ?`,
    [Math.max(minOdd, 1.01), maxOdd, g.min_odds]
  );
  // Une sélection par match, ordre aléatoire
  const byMatch = new Map();
  for (const r of rows.sort(() => Math.random() - 0.5)) if (!byMatch.has(r.match_id)) byMatch.set(r.match_id, r);
  const pool = [...byMatch.values()];
  if (!pool.length) throw badRequest('NO_EVENTS', 'Aucun événement disponible');

  const picked = [];
  let total = 1;
  for (const r of pool) {
    if (total >= targetOdds * 0.95 || picked.length >= g.max_selections) break;
    const next = total * Number(r.value);
    if (next <= targetOdds * 1.1 || !picked.length) {
      picked.push(r);
      total = next;
    }
  }
  return { targetOdds, totalOdds: Math.round(total * 100) / 100, selections: picked.map(leg) };
}

module.exports = { checkBet, book, loadBooking, generateBet };

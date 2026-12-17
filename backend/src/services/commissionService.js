const { query, withTransaction } = require('../config/db');
const { badRequest, notFound } = require('../utils/errors');
const { round2 } = require('../utils/money');
const walletService = require('./walletService');
const realtime = require('../realtime');

/**
 * Calcule la commission d'un admin pour une période [start, end] (dates incluses).
 * - stake : % du total des mises (hors tickets remboursés) placées sur la période
 * - ggr   : % du produit brut (mises - gains) des tickets réglés sur la période, minimum 0
 */
async function compute(adminId, start, end) {
  const [s] = await query('SELECT * FROM admin_settings WHERE admin_id = ?', [adminId]);
  if (!s || s.commission_mode === 'none' || !(s.commission_rate > 0)) {
    return { mode: s ? s.commission_mode : 'none', rate: 0, base: 0, amount: 0 };
  }
  let base;
  if (s.commission_mode === 'stake') {
    const [r] = await query(
      `SELECT COALESCE(SUM(stake),0) AS base FROM bets WHERE admin_id = ? AND status <> 'refunded'
       AND placed_at >= ? AND placed_at < ? + INTERVAL 1 DAY`,
      [adminId, start, end]
    );
    base = r.base;
  } else {
    const [r] = await query(
      `SELECT COALESCE(SUM(stake),0) - COALESCE(SUM(payout),0) AS base FROM bets
       WHERE admin_id = ? AND status IN ('won','lost','cashed_out') AND settled_at >= ? AND settled_at < ? + INTERVAL 1 DAY`,
      [adminId, start, end]
    );
    base = r.base;
  }
  const rate = Number(s.commission_rate);
  return { mode: s.commission_mode, rate, base: round2(base), amount: round2(Math.max(0, base) * rate / 100) };
}

/** Génère les commissions (non payées) de tous les admins pour une période */
async function generate(start, end) {
  if (start > end) throw badRequest('INVALID_PERIOD');
  const admins = await query(
    "SELECT u.id FROM users u JOIN admin_settings s ON s.admin_id = u.id WHERE u.role = 'admin' AND s.commission_mode <> 'none'"
  );
  const created = [];
  for (const a of admins) {
    const c = await compute(a.id, start, end);
    if (c.mode === 'none') continue;
    await query(
      `INSERT INTO commissions (admin_id, period_start, period_end, mode, base_amount, rate, amount) VALUES (?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE mode = IF(paid, mode, VALUES(mode)), base_amount = IF(paid, base_amount, VALUES(base_amount)),
         rate = IF(paid, rate, VALUES(rate)), amount = IF(paid, amount, VALUES(amount))`,
      [a.id, start, end, c.mode, c.base, c.rate, c.amount]
    );
    created.push({ adminId: a.id, ...c });
  }
  return created;
}

async function pay(commissionId) {
  const res = await withTransaction(async (conn) => {
    const [[c]] = await conn.query('SELECT * FROM commissions WHERE id = ? FOR UPDATE', [commissionId]);
    if (!c) throw notFound('COMMISSION_NOT_FOUND');
    if (c.paid) throw badRequest('ALREADY_PAID');
    let balance = null;
    if (c.amount > 0) {
      balance = await walletService.creditInTx(
        conn, c.admin_id, c.amount, 'commission', null, `Commission ${c.period_start.toISOString().slice(0, 10)} → ${c.period_end.toISOString().slice(0, 10)}`
      );
    }
    await conn.query('UPDATE commissions SET paid = 1, paid_at = UTC_TIMESTAMP() WHERE id = ?', [commissionId]);
    return { adminId: c.admin_id, balance };
  });
  if (res.balance !== null) realtime.emitBalance(res.adminId, res.balance);
  return res;
}

async function list({ adminId, paid }) {
  const where = [];
  const params = [];
  if (adminId) { where.push('c.admin_id = ?'); params.push(adminId); }
  if (paid !== undefined) { where.push('c.paid = ?'); params.push(paid ? 1 : 0); }
  return query(
    `SELECT c.*, u.username AS admin_username FROM commissions c JOIN users u ON u.id = c.admin_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.period_end DESC, c.id DESC LIMIT 200`,
    params
  );
}

module.exports = { compute, generate, pay, list };

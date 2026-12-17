const { withTransaction } = require('../config/db');
const { badRequest, forbidden, notFound } = require('../utils/errors');
const { round2 } = require('../utils/money');
const realtime = require('../realtime');

// Verrouille les comptes dans un ordre stable (id croissant) pour éviter les deadlocks
async function lockUsers(conn, ids) {
  const unique = [...new Set(ids.filter(Boolean))].sort((a, b) => a - b);
  const [rows] = await conn.query(
    `SELECT id, role, parent_id, balance, status FROM users WHERE id IN (?) ORDER BY id FOR UPDATE`,
    [unique]
  );
  const map = new Map(rows.map((r) => [r.id, r]));
  for (const id of unique) if (!map.has(id)) throw notFound('USER_NOT_FOUND');
  return map;
}

async function insertTx(conn, tx) {
  const [res] = await conn.query('INSERT INTO transactions SET ?', [tx]);
  return res.insertId;
}

async function setBalance(conn, userId, balance) {
  await conn.query('UPDATE users SET balance = ? WHERE id = ?', [balance, userId]);
}

// Vérifie que l'acteur a le droit de gérer la cible (hiérarchie)
function assertCanManage(actor, target) {
  if (actor.role === 'superadmin') {
    if (target.role === 'superadmin') throw forbidden('CANNOT_MANAGE_SUPERADMIN');
    return;
  }
  if (actor.role === 'admin' && target.role === 'player' && target.parent_id === actor.id) return;
  throw forbidden('NOT_YOUR_USER');
}

/**
 * Dépôt : l'acteur charge le compte de la cible.
 * - superadmin : crée le crédit (solde illimité), ne débite rien
 * - admin : débite son propre solde
 */
async function deposit(actor, targetId, amount, note) {
  amount = round2(amount);
  if (!(amount > 0)) throw badRequest('INVALID_AMOUNT');
  const result = await withTransaction(async (conn) => {
    const users = await lockUsers(conn, [actor.id, targetId]);
    const me = users.get(actor.id);
    const target = users.get(targetId);
    assertCanManage(me, target);
    if (target.status !== 'active') throw badRequest('TARGET_BLOCKED');

    const tx = {
      type: 'deposit', amount, to_user_id: target.id, created_by: me.id, note: note || null,
      to_balance_before: target.balance, to_balance_after: round2(target.balance + amount),
    };
    if (me.role !== 'superadmin') {
      if (me.balance < amount) throw badRequest('INSUFFICIENT_BALANCE', 'Solde insuffisant');
      tx.from_user_id = me.id;
      tx.from_balance_before = me.balance;
      tx.from_balance_after = round2(me.balance - amount);
      await setBalance(conn, me.id, tx.from_balance_after);
    }
    await setBalance(conn, target.id, tx.to_balance_after);
    const id = await insertTx(conn, tx);
    return { id, ...tx };
  });
  emitBalances(result);
  return result;
}

/**
 * Retrait / reprise : l'acteur récupère du crédit sur le compte de la cible.
 * - superadmin : le crédit est retiré du système
 * - admin : le crédit revient sur son solde
 */
async function withdraw(actor, targetId, amount, note) {
  amount = round2(amount);
  if (!(amount > 0)) throw badRequest('INVALID_AMOUNT');
  const result = await withTransaction(async (conn) => {
    const users = await lockUsers(conn, [actor.id, targetId]);
    const me = users.get(actor.id);
    const target = users.get(targetId);
    assertCanManage(me, target);
    if (target.balance < amount) throw badRequest('INSUFFICIENT_BALANCE', 'Solde de la cible insuffisant');

    const tx = {
      type: 'withdraw', amount, from_user_id: target.id, created_by: me.id, note: note || null,
      from_balance_before: target.balance, from_balance_after: round2(target.balance - amount),
    };
    await setBalance(conn, target.id, tx.from_balance_after);
    if (me.role !== 'superadmin') {
      tx.to_user_id = me.id;
      tx.to_balance_before = me.balance;
      tx.to_balance_after = round2(me.balance + amount);
      await setBalance(conn, me.id, tx.to_balance_after);
    }
    const id = await insertTx(conn, tx);
    return { id, ...tx };
  });
  emitBalances(result);
  return result;
}

// Crédit système (gain, remboursement, commission) dans une transaction existante.
// `extra` : colonnes supplémentaires de la ligne transactions (ex. ref_casino_round_id).
async function creditInTx(conn, userId, amount, type, refBetId, note, extra) {
  const [[u]] = await conn.query('SELECT balance FROM users WHERE id = ? FOR UPDATE', [userId]);
  const after = round2(u.balance + amount);
  await setBalance(conn, userId, after);
  const txId = await insertTx(conn, {
    type, amount, to_user_id: userId, to_balance_before: u.balance, to_balance_after: after,
    ref_bet_id: refBetId || null, note: note || null, ...extra,
  });
  return extra ? { balance: after, txId } : after;
}

// Débit système (mise) dans une transaction existante
async function debitInTx(conn, userId, amount, type, refBetId, note, extra) {
  const [[u]] = await conn.query('SELECT balance FROM users WHERE id = ? FOR UPDATE', [userId]);
  if (u.balance < amount) throw badRequest('INSUFFICIENT_BALANCE', 'Solde insuffisant');
  const after = round2(u.balance - amount);
  await setBalance(conn, userId, after);
  const txId = await insertTx(conn, {
    type, amount, from_user_id: userId, from_balance_before: u.balance, from_balance_after: after,
    ref_bet_id: refBetId || null, note: note || null, ...extra,
  });
  return extra ? { balance: after, txId } : after;
}

function emitBalances(tx) {
  if (tx.from_user_id) realtime.emitBalance(tx.from_user_id, tx.from_balance_after);
  if (tx.to_user_id) realtime.emitBalance(tx.to_user_id, tx.to_balance_after);
}

module.exports = { deposit, withdraw, creditInTx, debitInTx, assertCanManage };

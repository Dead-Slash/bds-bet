// Casino en seamless wallet : catalogue, lancement des jeux et callbacks des fournisseurs
// (mise / gain / remboursement débités ou crédités directement sur users.balance).
const crypto = require('crypto');
const env = require('../config/env');
const { query, withTransaction } = require('../config/db');
const { badRequest, conflict, forbidden, notFound, unauthorized } = require('../utils/errors');
const { round2 } = require('../utils/money');
const { getProvider, enabledProviders } = require('../providers/casino');
const walletService = require('./walletService');
const settingsService = require('./settingsService');
const betService = require('./betService');
const realtime = require('../realtime');

const GAME_FIELDS = `g.id, g.provider, g.external_id, g.studio, g.name, g.category, g.thumbnail_url, g.sym,
  g.color1, g.color2, g.is_new, g.is_top, g.popularity, g.sort_order`;

// ---------------------------------------------------------------- Catalogue joueur

async function listGames({ category, studio, q } = {}) {
  const providers = enabledProviders();
  if (!providers.length) return [];
  const where = ['g.enabled = 1', 'g.provider IN (?)'];
  const params = [providers];
  if (category === 'top') where.push("g.is_top = 1 AND g.category NOT IN ('live','virtual')");
  else if (category) { where.push('g.category = ?'); params.push(category); }
  if (studio) { where.push('g.studio = ?'); params.push(studio); }
  if (q) { where.push('g.name LIKE ?'); params.push(`%${q}%`); }
  return query(
    `SELECT ${GAME_FIELDS} FROM casino_games g WHERE ${where.join(' AND ')} ORDER BY g.sort_order, g.popularity DESC, g.name`,
    params
  );
}

// Éditeurs pour le filtre « Filtrer par » (option : limités à une catégorie)
async function listStudios({ category } = {}) {
  const providers = enabledProviders();
  if (!providers.length) return [];
  const where = ['enabled = 1', 'provider IN (?)'];
  const params = [providers];
  if (category === 'top') where.push("is_top = 1 AND category NOT IN ('live','virtual')");
  else if (category) { where.push('category = ?'); params.push(category); }
  return query(
    `SELECT studio, COUNT(*) AS games, MAX(is_new) AS has_new FROM casino_games
     WHERE ${where.join(' AND ')} GROUP BY studio ORDER BY games DESC, studio`,
    params
  );
}

// ---------------------------------------------------------------- Lancement

async function launch(user, gameId, lang) {
  const [game] = await query('SELECT * FROM casino_games WHERE id = ?', [gameId]);
  if (!game || !game.enabled) throw notFound('GAME_NOT_FOUND');
  const provider = getProvider(game.provider);
  const token = crypto.randomBytes(24).toString('hex');
  await query(
    'INSERT INTO casino_sessions (token, user_id, game_id, expires_at) VALUES (?, ?, ?, UTC_TIMESTAMP() + INTERVAL ? MINUTE)',
    [token, user.id, game.id, env.casino.sessionTtlMin]
  );
  // Ménage des sessions expirées depuis plus d'un jour
  query('DELETE FROM casino_sessions WHERE expires_at < UTC_TIMESTAMP() - INTERVAL 1 DAY').catch(() => {});
  return {
    url: provider.launchUrl({ game, session: { token }, lang: lang || user.language }),
    game: { id: game.id, name: game.name, category: game.category, studio: game.studio },
  };
}

// ---------------------------------------------------------------- Callbacks fournisseur

async function findSession(provider, token) {
  const [s] = await query(
    `SELECT s.*, s.expires_at < UTC_TIMESTAMP() AS expired, g.provider, g.external_id, g.name AS game_name
     FROM casino_sessions s JOIN casino_games g ON g.id = s.game_id WHERE s.token = ?`,
    [token]
  );
  if (!s || s.provider !== provider) throw unauthorized('INVALID_SESSION');
  return s;
}

async function currentBalance(userId) {
  const [u] = await query('SELECT balance FROM users WHERE id = ?', [userId]);
  return u.balance;
}

// Mouvement déjà traité : on renvoie le même résultat sans rejouer l'opération
async function findTx(conn, provider, providerTxId) {
  const [[tx]] = await conn.query('SELECT * FROM casino_tx WHERE provider = ? AND provider_tx_id = ? FOR UPDATE', [provider, providerTxId]);
  return tx;
}

async function insertCasinoTx(conn, row) {
  await conn.query('INSERT INTO casino_tx SET ?', [row]);
}

// Deux callbacks identiques simultanés : le second heurte la contrainte UNIQUE, on relit le résultat du premier
async function idempotent(provider, providerTxId, fn) {
  try {
    return await withTransaction(fn);
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    const [tx] = await query('SELECT * FROM casino_tx WHERE provider = ? AND provider_tx_id = ?', [provider, providerTxId]);
    if (!tx) throw err;
    return { balance: tx.balance_after, duplicate: true };
  }
}

async function bet(provider, session, cb) {
  const amount = round2(cb.amount);
  if (!(amount > 0)) throw badRequest('INVALID_AMOUNT');
  const [user] = await query('SELECT id, parent_id, role, status FROM users WHERE id = ?', [session.user_id]);
  const limits = await betService.getLimits(user);
  if (amount > limits.maxStake) throw badRequest('STAKE_TOO_HIGH', null, { max: limits.maxStake });

  return idempotent(provider, cb.txId, async (conn) => {
    const done = await findTx(conn, provider, cb.txId);
    if (done) return { balance: done.balance_after, duplicate: true };
    if (session.expired) throw unauthorized('SESSION_EXPIRED');
    const [[u]] = await conn.query('SELECT status FROM users WHERE id = ? FOR UPDATE', [session.user_id]);
    if (u.status !== 'active') throw forbidden('ACCOUNT_BLOCKED');

    await conn.query(
      `INSERT INTO casino_rounds (provider, round_id, user_id, game_id) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
      [provider, cb.roundId, session.user_id, session.game_id]
    );
    const [[round]] = await conn.query('SELECT * FROM casino_rounds WHERE id = LAST_INSERT_ID() FOR UPDATE');
    if (round.user_id !== session.user_id) throw conflict('ROUND_MISMATCH');
    if (round.status !== 'open') throw conflict('ROUND_CLOSED');

    const { balance, txId } = await walletService.debitInTx(
      conn, session.user_id, amount, 'casino_bet', null, session.game_name, { ref_casino_round_id: round.id }
    );
    await conn.query('UPDATE casino_rounds SET total_bet = total_bet + ? WHERE id = ?', [amount, round.id]);
    await insertCasinoTx(conn, {
      provider, provider_tx_id: cb.txId, round_id: round.id, user_id: session.user_id, type: 'bet', amount,
      balance_after: balance, transaction_id: txId,
    });
    return { balance };
  });
}

async function win(provider, session, cb) {
  const amount = round2(cb.amount);
  if (amount < 0) throw badRequest('INVALID_AMOUNT');
  return idempotent(provider, cb.txId, async (conn) => {
    const done = await findTx(conn, provider, cb.txId);
    if (done) return { balance: done.balance_after, duplicate: true };
    const [[round]] = await conn.query('SELECT * FROM casino_rounds WHERE provider = ? AND round_id = ? FOR UPDATE', [provider, cb.roundId]);
    if (!round || round.user_id !== session.user_id) throw notFound('ROUND_NOT_FOUND');
    if (round.status === 'refunded') throw conflict('ROUND_REFUNDED');

    let balance;
    let transactionId = null;
    if (amount > 0) {
      ({ balance, txId: transactionId } = await walletService.creditInTx(
        conn, session.user_id, amount, 'casino_win', null, session.game_name, { ref_casino_round_id: round.id }
      ));
    } else {
      const [[u]] = await conn.query('SELECT balance FROM users WHERE id = ? FOR UPDATE', [session.user_id]);
      balance = u.balance;
    }
    await conn.query(
      'UPDATE casino_rounds SET total_win = total_win + ?, status = ? WHERE id = ?',
      [amount, cb.endRound ? 'closed' : round.status, round.id]
    );
    await insertCasinoTx(conn, {
      provider, provider_tx_id: cb.txId, round_id: round.id, user_id: session.user_id, type: 'win', amount,
      balance_after: balance, transaction_id: transactionId,
    });
    return { balance };
  });
}

// Annule une mise (erreur ou round interrompu chez le fournisseur). Mise inconnue : rien à rendre.
async function refund(provider, session, cb) {
  return idempotent(provider, cb.txId, async (conn) => {
    const done = await findTx(conn, provider, cb.txId);
    if (done) return { balance: done.balance_after, duplicate: true };
    const original = await findTx(conn, provider, cb.refTxId);
    let balance;
    let amount = 0;
    let transactionId = null;
    if (original && original.type === 'bet' && !original.refunded && original.user_id === session.user_id) {
      amount = original.amount;
      ({ balance, txId: transactionId } = await walletService.creditInTx(
        conn, session.user_id, amount, 'casino_refund', null, session.game_name, { ref_casino_round_id: original.round_id }
      ));
      await conn.query('UPDATE casino_tx SET refunded = 1 WHERE id = ?', [original.id]);
      await conn.query(
        `UPDATE casino_rounds SET total_bet = total_bet - ?, status = IF(total_bet <= 0 AND total_win = 0, 'refunded', status)
         WHERE id = ?`,
        [amount, original.round_id]
      );
    } else {
      const [[u]] = await conn.query('SELECT balance FROM users WHERE id = ? FOR UPDATE', [session.user_id]);
      balance = u.balance;
    }
    await insertCasinoTx(conn, {
      provider, provider_tx_id: cb.txId, round_id: original ? original.round_id : null, user_id: session.user_id,
      type: 'refund', amount, ref_tx_id: cb.refTxId, balance_after: balance, transaction_id: transactionId,
    });
    return { balance };
  });
}

/**
 * Point d'entrée unique des callbacks : req = { headers, rawBody, body }.
 * Renvoie { status, body } au format du fournisseur (les erreurs aussi).
 */
async function handleCallback(providerName, action, req) {
  const provider = getProvider(providerName);
  try {
    provider.verifyCallback(req);
    const cb = provider.mapCallback(action, req);
    const session = await findSession(providerName, cb.token);
    let result;
    if (cb.action === 'authenticate') {
      const [u] = await query('SELECT username, balance, status FROM users WHERE id = ?', [session.user_id]);
      if (u.status !== 'active') throw forbidden('ACCOUNT_BLOCKED');
      if (session.expired) throw unauthorized('SESSION_EXPIRED');
      const { currency } = await settingsService.getAll();
      result = { userId: String(session.user_id), username: u.username, balance: u.balance, currency, gameId: session.external_id };
    } else if (cb.action === 'balance') {
      result = { balance: await currentBalance(session.user_id) };
    } else {
      const fn = { bet, win, refund }[cb.action];
      result = await fn(providerName, session, cb);
      if (!result.duplicate) realtime.emitBalance(session.user_id, result.balance);
      delete result.duplicate;
    }
    return provider.reply(result);
  } catch (err) {
    if (!err.status) console.error('casino callback', err);
    return provider.replyError(err);
  }
}

// ---------------------------------------------------------------- Superadmin

async function adminListGames() {
  return query(`SELECT g.*, (SELECT COUNT(*) FROM casino_rounds r WHERE r.game_id = g.id) AS rounds
                FROM casino_games g ORDER BY g.category, g.sort_order, g.name`);
}

const EDITABLE = ['name', 'studio', 'category', 'thumbnail_url', 'is_new', 'is_top', 'popularity', 'sort_order', 'enabled'];

async function adminUpdateGame(id, patch) {
  const fields = Object.keys(patch).filter((k) => EDITABLE.includes(k));
  if (!fields.length) throw badRequest('NOTHING_TO_UPDATE');
  const values = fields.map((k) => (typeof patch[k] === 'boolean' ? Number(patch[k]) : patch[k]));
  const res = await query(`UPDATE casino_games SET ${fields.map((k) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...values, id]);
  if (!res.affectedRows) throw notFound('GAME_NOT_FOUND');
  const [game] = await query('SELECT * FROM casino_games WHERE id = ?', [id]);
  return game;
}

async function adminListRounds({ userId, gameId, category, from, to, page = 1, limit = 20 }) {
  const where = [];
  const params = [];
  if (userId) { where.push('r.user_id = ?'); params.push(userId); }
  if (gameId) { where.push('r.game_id = ?'); params.push(gameId); }
  if (category) { where.push('g.category = ?'); params.push(category); }
  if (from) { where.push('r.created_at >= ?'); params.push(from); }
  if (to) { where.push('r.created_at < ? + INTERVAL 1 DAY'); params.push(to); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const items = await query(
    `SELECT r.*, u.username, g.name AS game_name, g.category, g.studio
     FROM casino_rounds r JOIN users u ON u.id = r.user_id JOIN casino_games g ON g.id = r.game_id
     ${whereSql} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit]
  );
  const [totals] = await query(
    `SELECT COUNT(*) AS total, COALESCE(SUM(r.total_bet),0) AS total_bet, COALESCE(SUM(r.total_win),0) AS total_win,
            COALESCE(SUM(r.total_bet - r.total_win),0) AS ggr
     FROM casino_rounds r JOIN casino_games g ON g.id = r.game_id ${whereSql}`,
    params
  );
  return { items, ...totals, page, limit };
}

module.exports = {
  listGames, listStudios, launch, handleCallback,
  adminListGames, adminUpdateGame, adminListRounds,
};

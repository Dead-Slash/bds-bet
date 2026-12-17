const { query } = require('../config/db');

/** Historique des transactions visible par l'acteur */
async function listTransactions(actor, { userId, type, from, to, page = 1, limit = 20 }) {
  const where = [];
  const params = [];
  if (actor.role === 'player') {
    where.push('(t.from_user_id = ? OR t.to_user_id = ?)');
    params.push(actor.id, actor.id);
  } else if (actor.role === 'admin') {
    // L'admin voit ses propres mouvements et ceux de ses joueurs
    where.push(`(t.from_user_id = ? OR t.to_user_id = ? OR t.from_user_id IN (SELECT id FROM users WHERE parent_id = ?)
                 OR t.to_user_id IN (SELECT id FROM users WHERE parent_id = ?))`);
    params.push(actor.id, actor.id, actor.id, actor.id);
  }
  if (userId) { where.push('(t.from_user_id = ? OR t.to_user_id = ?)'); params.push(userId, userId); }
  if (type) { where.push('t.type = ?'); params.push(type); }
  if (from) { where.push('t.created_at >= ?'); params.push(from); }
  if (to) { where.push('t.created_at < ? + INTERVAL 1 DAY'); params.push(to); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const items = await query(
    `SELECT t.*, fu.username AS from_username, fu.role AS from_role, tu.username AS to_username, tu.role AS to_role,
            cb.username AS created_by_username, b.code AS bet_code, cg.name AS casino_game
     FROM transactions t
     LEFT JOIN users fu ON fu.id = t.from_user_id
     LEFT JOIN users tu ON tu.id = t.to_user_id
     LEFT JOIN users cb ON cb.id = t.created_by
     LEFT JOIN bets b ON b.id = t.ref_bet_id
     LEFT JOIN casino_rounds cr ON cr.id = t.ref_casino_round_id
     LEFT JOIN casino_games cg ON cg.id = cr.game_id
     ${whereSql} ORDER BY t.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit]
  );
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM transactions t ${whereSql}`, params);
  return { items, total, page, limit };
}

async function betStats(where, params) {
  const [r] = await query(
    `SELECT COUNT(*) AS bets_count,
       COALESCE(SUM(stake),0) AS total_stake,
       COALESCE(SUM(CASE WHEN status IN ('won','refunded','cashed_out') THEN payout ELSE 0 END),0) AS total_payout,
       COALESCE(SUM(CASE WHEN status = 'pending' THEN stake ELSE 0 END),0) AS pending_stake,
       COALESCE(SUM(CASE WHEN status = 'pending' THEN potential_win ELSE 0 END),0) AS pending_exposure,
       SUM(status = 'pending') AS pending_count, SUM(status = 'won') AS won_count, SUM(status = 'lost') AS lost_count
     FROM bets WHERE ${where}`,
    params
  );
  const settledStake = await query(
    `SELECT COALESCE(SUM(stake),0) - COALESCE(SUM(payout),0) AS ggr FROM bets WHERE status IN ('won','lost','refunded','cashed_out') AND ${where}`,
    params
  );
  return { ...r, ggr: settledStake[0].ggr };
}

async function dashboard(actor, { from, to }) {
  const period = [];
  const pParams = [];
  if (from) { period.push('placed_at >= ?'); pParams.push(from); }
  if (to) { period.push('placed_at < ? + INTERVAL 1 DAY'); pParams.push(to); }

  if (actor.role === 'superadmin') {
    const [users] = await query(
      `SELECT SUM(role='admin') AS admins, SUM(role='player') AS players,
         COALESCE(SUM(CASE WHEN role='admin' THEN balance END),0) AS admins_balance,
         COALESCE(SUM(CASE WHEN role='player' THEN balance END),0) AS players_balance
       FROM users`
    );
    const [credit] = await query(
      `SELECT COALESCE(SUM(CASE WHEN type='deposit' AND from_user_id IS NULL AND created_by IN (SELECT id FROM users WHERE role='superadmin') THEN amount END),0) AS credited,
              COALESCE(SUM(CASE WHEN type='withdraw' AND to_user_id IS NULL THEN amount END),0) AS withdrawn
       FROM transactions`
    );
    const stats = await betStats(['1=1', ...period].join(' AND '), pParams);
    const topAdmins = await query(
      `SELECT u.id, u.username, u.balance, COUNT(b.id) AS bets_count, COALESCE(SUM(b.stake),0) AS total_stake,
              COALESCE(SUM(CASE WHEN b.status IN ('won','lost','refunded','cashed_out') THEN b.stake - COALESCE(b.payout,0) END),0) AS ggr
       FROM users u LEFT JOIN bets b ON b.admin_id = u.id ${period.length ? `AND ${period.map((p) => `b.${p}`).join(' AND ')}` : ''}
       WHERE u.role = 'admin' GROUP BY u.id ORDER BY total_stake DESC LIMIT 10`,
      pParams
    );
    return { users, credit, bets: stats, topAdmins };
  }

  // Admin
  const [users] = await query(
    `SELECT COUNT(*) AS players, COALESCE(SUM(balance),0) AS players_balance,
            SUM(status='active') AS active_players FROM users WHERE parent_id = ? AND role = 'player'`,
    [actor.id]
  );
  const [me] = await query('SELECT balance FROM users WHERE id = ?', [actor.id]);
  const stats = await betStats(['admin_id = ?', ...period].join(' AND '), [actor.id, ...pParams]);
  const topPlayers = await query(
    `SELECT u.id, u.username, u.balance, COUNT(b.id) AS bets_count, COALESCE(SUM(b.stake),0) AS total_stake,
            COALESCE(SUM(b.payout),0) AS total_payout
     FROM users u LEFT JOIN bets b ON b.player_id = u.id ${period.length ? `AND ${period.map((p) => `b.${p}`).join(' AND ')}` : ''}
     WHERE u.parent_id = ? GROUP BY u.id ORDER BY total_stake DESC LIMIT 10`,
    [...pParams, actor.id]
  );
  return { balance: me.balance, users, bets: stats, topPlayers };
}

module.exports = { listTransactions, dashboard };

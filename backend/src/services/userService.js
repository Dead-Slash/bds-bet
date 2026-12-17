const bcrypt = require('bcryptjs');
const { query, withTransaction } = require('../config/db');
const { forbidden, notFound, badRequest } = require('../utils/errors');

const PUBLIC_FIELDS =
  'u.id, u.username, u.role, u.parent_id, u.full_name, u.phone, u.balance, u.status, u.language, u.last_login_at, u.created_at';

async function createUser(actor, data) {
  const role = actor.role === 'superadmin' ? data.role || 'admin' : 'player';
  if (actor.role === 'admin' && data.role && data.role !== 'player') throw forbidden('ADMIN_CAN_ONLY_CREATE_PLAYERS');
  if (role === 'superadmin') throw forbidden();

  // Le superadmin peut créer un joueur directement rattaché à un admin
  let parentId = actor.id;
  if (actor.role === 'superadmin' && role === 'player') {
    if (!data.parent_id) throw badRequest('PARENT_REQUIRED', 'Un joueur doit être rattaché à un admin');
    const [p] = await query('SELECT id FROM users WHERE id = ? AND role = "admin"', [data.parent_id]);
    if (!p) throw notFound('ADMIN_NOT_FOUND');
    parentId = p.id;
  }

  const hash = await bcrypt.hash(data.password, 10);
  return withTransaction(async (conn) => {
    const [res] = await conn.query(
      'INSERT INTO users (username, password_hash, role, parent_id, full_name, phone, language) VALUES (?,?,?,?,?,?,?)',
      [data.username, hash, role, parentId, data.full_name || null, data.phone || null, data.language || 'fr']
    );
    if (role === 'admin') await conn.query('INSERT INTO admin_settings (admin_id) VALUES (?)', [res.insertId]);
    return getUser(res.insertId, conn);
  });
}

async function getUser(id, conn) {
  const sql = `SELECT ${PUBLIC_FIELDS}, p.username AS parent_username FROM users u
               LEFT JOIN users p ON p.id = u.parent_id WHERE u.id = ?`;
  const rows = conn ? (await conn.query(sql, [id]))[0] : await query(sql, [id]);
  return rows[0] || null;
}

// Charge la cible et vérifie que l'acteur peut la gérer
async function getManagedUser(actor, id) {
  const user = await getUser(id);
  if (!user) throw notFound('USER_NOT_FOUND');
  if (user.role === 'superadmin') throw forbidden();
  if (actor.role === 'admin' && (user.role !== 'player' || user.parent_id !== actor.id)) throw forbidden('NOT_YOUR_USER');
  return user;
}

async function listUsers(actor, { role, parentId, search, status, page = 1, limit = 20 }) {
  const where = ['u.role <> "superadmin"'];
  const params = [];
  if (actor.role === 'admin') {
    where.push('u.parent_id = ?', 'u.role = "player"');
    params.push(actor.id);
  } else {
    if (role) { where.push('u.role = ?'); params.push(role); }
    if (parentId) { where.push('u.parent_id = ?'); params.push(parentId); }
  }
  if (status) { where.push('u.status = ?'); params.push(status); }
  if (search) {
    where.push('(u.username LIKE ? OR u.full_name LIKE ? OR u.phone LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const whereSql = where.join(' AND ');
  const offset = (page - 1) * limit;
  const rows = await query(
    `SELECT ${PUBLIC_FIELDS}, p.username AS parent_username,
       (SELECT COUNT(*) FROM users c WHERE c.parent_id = u.id) AS children_count,
       s.commission_mode, s.commission_rate, s.max_win_group, s.min_stake AS group_min_stake, s.max_stake AS group_max_stake,
       l.max_win AS player_max_win, l.min_stake AS player_min_stake, l.max_stake AS player_max_stake
     FROM users u
     LEFT JOIN users p ON p.id = u.parent_id
     LEFT JOIN admin_settings s ON s.admin_id = u.id
     LEFT JOIN player_limits l ON l.player_id = u.id
     WHERE ${whereSql} ORDER BY u.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM users u WHERE ${whereSql}`, params);
  return { items: rows, total, page, limit };
}

async function updateUser(actor, id, data) {
  await getManagedUser(actor, id);
  const fields = {};
  for (const k of ['full_name', 'phone', 'status', 'language']) if (data[k] !== undefined) fields[k] = data[k];
  if (data.password) fields.password_hash = await bcrypt.hash(data.password, 10);
  if (Object.keys(fields).length) await query('UPDATE users SET ? WHERE id = ?', [fields, id]);
  if (fields.status === 'blocked' || fields.password_hash) {
    await query('DELETE FROM refresh_tokens WHERE user_id = ?', [id]);
  }
  return getUser(id);
}

async function updateAdminSettings(adminId, data) {
  const [a] = await query('SELECT id FROM users WHERE id = ? AND role = "admin"', [adminId]);
  if (!a) throw notFound('ADMIN_NOT_FOUND');
  await query(
    `INSERT INTO admin_settings (admin_id, commission_mode, commission_rate, max_win_group, min_stake, max_stake)
     VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE commission_mode=VALUES(commission_mode), commission_rate=VALUES(commission_rate),
       max_win_group=VALUES(max_win_group), min_stake=VALUES(min_stake), max_stake=VALUES(max_stake)`,
    [adminId, data.commission_mode, data.commission_rate, data.max_win_group ?? null, data.min_stake ?? null, data.max_stake ?? null]
  );
  const [s] = await query('SELECT * FROM admin_settings WHERE admin_id = ?', [adminId]);
  return s;
}

async function updatePlayerLimits(playerId, data) {
  const [p] = await query('SELECT id FROM users WHERE id = ? AND role = "player"', [playerId]);
  if (!p) throw notFound('PLAYER_NOT_FOUND');
  await query(
    `INSERT INTO player_limits (player_id, max_win, min_stake, max_stake) VALUES (?,?,?,?)
     ON DUPLICATE KEY UPDATE max_win=VALUES(max_win), min_stake=VALUES(min_stake), max_stake=VALUES(max_stake)`,
    [playerId, data.max_win ?? null, data.min_stake ?? null, data.max_stake ?? null]
  );
  const [l] = await query('SELECT * FROM player_limits WHERE player_id = ?', [playerId]);
  return l;
}

module.exports = {
  createUser, getUser, getManagedUser, listUsers, updateUser, updateAdminSettings, updatePlayerLimits,
};

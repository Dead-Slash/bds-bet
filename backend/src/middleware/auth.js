const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { query } = require('../config/db');
const { unauthorized, forbidden } = require('../utils/errors');

// Vérifie le JWT (header Authorization: Bearer) et charge l'utilisateur actif
async function authenticate(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw unauthorized('NO_TOKEN');
    let payload;
    try {
      payload = jwt.verify(token, env.jwt.accessSecret);
    } catch {
      throw unauthorized('INVALID_TOKEN');
    }
    const [user] = await query(
      'SELECT id, username, role, parent_id, balance, status, language FROM users WHERE id = ?',
      [payload.sub]
    );
    if (!user) throw unauthorized('USER_NOT_FOUND');
    if (user.status !== 'active') throw forbidden('ACCOUNT_BLOCKED');
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return next(forbidden('WRONG_ROLE'));
  next();
};

module.exports = { authenticate, requireRole };

const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const env = require('../config/env');
const { query } = require('../config/db');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/auth');
const { unauthorized, forbidden, badRequest } = require('../utils/errors');
const audit = require('../services/auditService');
const settingsService = require('../services/settingsService');

const router = express.Router();
const REFRESH_COOKIE = 'bds_refresh';

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function signAccess(user) {
  return jwt.sign({ sub: user.id, role: user.role }, env.jwt.accessSecret, { expiresIn: env.jwt.accessExpires });
}

async function issueRefresh(res, userId) {
  const token = crypto.randomBytes(48).toString('hex');
  const expires = new Date(Date.now() + env.jwt.refreshDays * 86400000);
  await query('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES (?,?,?)', [userId, sha256(token), expires]);
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: env.cookieSecure, expires, path: '/api/auth',
  });
}

const publicUser = (u) => ({
  id: u.id, username: u.username, role: u.role, balance: u.balance, language: u.language,
  full_name: u.full_name, parent_id: u.parent_id,
});

router.post(
  '/login',
  loginLimiter,
  validate({
    body: z.object({
      username: z.string().min(1).max(50),
      password: z.string().min(1).max(100),
      // Chaque interface n'accepte que ses comptes : site joueur ↔ joueurs, back-office ↔ admins/superadmin
      portal: z.enum(['player', 'staff']),
    }),
  }),
  async (req, res) => {
    const [user] = await query('SELECT * FROM users WHERE username = ?', [req.body.username]);
    if (!user || !(await bcrypt.compare(req.body.password, user.password_hash))) {
      await audit.log(user && user.id, 'login_failed', { username: req.body.username }, req.ip);
      throw unauthorized('INVALID_CREDENTIALS', 'Identifiants incorrects');
    }
    // Même réponse qu'un mauvais mot de passe : ne révèle pas qu'un compte staff existe sur le site joueur
    if ((user.role === 'player') !== (req.body.portal === 'player')) {
      await audit.log(user.id, 'login_wrong_portal', { portal: req.body.portal }, req.ip);
      throw unauthorized('INVALID_CREDENTIALS', 'Identifiants incorrects');
    }
    if (user.status !== 'active') throw forbidden('ACCOUNT_BLOCKED', 'Compte bloqué');
    // Un joueur dont l'admin est bloqué ne peut pas se connecter
    if (user.role === 'player') {
      const [parent] = await query('SELECT status FROM users WHERE id = ?', [user.parent_id]);
      if (!parent || parent.status !== 'active') throw forbidden('ACCOUNT_BLOCKED', 'Compte bloqué');
    }
    await query('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?', [user.id]);
    await issueRefresh(res, user.id);
    await audit.log(user.id, 'login', null, req.ip);
    res.json({ accessToken: signAccess(user), user: publicUser(user) });
  }
);

router.post('/refresh', async (req, res) => {
  const token = req.cookies[REFRESH_COOKIE];
  if (!token) throw unauthorized('NO_REFRESH');
  const [row] = await query(
    'SELECT u.* FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id WHERE rt.token_hash = ? AND rt.expires_at > UTC_TIMESTAMP()',
    [sha256(token)]
  );
  if (!row) throw unauthorized('INVALID_REFRESH');
  if (row.status !== 'active') throw forbidden('ACCOUNT_BLOCKED');
  // Rotation du refresh token
  await query('DELETE FROM refresh_tokens WHERE token_hash = ?', [sha256(token)]);
  await issueRefresh(res, row.id);
  res.json({ accessToken: signAccess(row), user: publicUser(row) });
});

router.post('/logout', async (req, res) => {
  const token = req.cookies[REFRESH_COOKIE];
  if (token) await query('DELETE FROM refresh_tokens WHERE token_hash = ?', [sha256(token)]);
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
  res.json({ ok: true });
});

router.get('/me', authenticate, async (req, res) => {
  const [user] = await query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  const settings = await settingsService.getAll();
  res.json({ user: publicUser(user), currency: settings.currency });
});

router.post(
  '/change-password',
  authenticate,
  validate({ body: z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(6).max(100) }) }),
  async (req, res) => {
    const [user] = await query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!(await bcrypt.compare(req.body.currentPassword, user.password_hash))) {
      throw badRequest('WRONG_PASSWORD', 'Mot de passe actuel incorrect');
    }
    await query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(req.body.newPassword, 10), req.user.id]);
    await audit.log(req.user.id, 'change_password', null, req.ip);
    res.json({ ok: true });
  }
);

router.patch(
  '/language',
  authenticate,
  validate({ body: z.object({ language: z.enum(['fr', 'en', 'ar']) }) }),
  async (req, res) => {
    await query('UPDATE users SET language = ? WHERE id = ?', [req.body.language, req.user.id]);
    res.json({ ok: true });
  }
);

module.exports = router;

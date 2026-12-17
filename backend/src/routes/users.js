// Gestion des comptes (superadmin : admins + joueurs ; admin : ses joueurs) et transferts de crédit
const express = require('express');
const { requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const s = require('./schemas');
const userService = require('../services/userService');
const walletService = require('../services/walletService');
const betService = require('../services/betService');
const audit = require('../services/auditService');
const { badRequest } = require('../utils/errors');

const router = express.Router();
router.use(requireRole('superadmin', 'admin'));

router.get(
  '/',
  validate({
    query: s.z.object({
      role: s.z.enum(['admin', 'player']).optional(),
      parentId: s.id.optional(),
      status: s.z.enum(['active', 'blocked']).optional(),
      search: s.z.string().max(50).optional(),
      ...s.pagination,
    }),
  }),
  async (req, res) => res.json(await userService.listUsers(req.user, req.validQuery))
);

router.post(
  '/',
  validate({
    body: s.z.object({
      username: s.username,
      password: s.password,
      role: s.z.enum(['admin', 'player']).optional(),
      parent_id: s.id.optional(),
      full_name: s.z.string().max(100).optional(),
      phone: s.z.string().max(30).optional(),
      language: s.z.enum(['fr', 'en', 'ar']).optional(),
      initial_balance: s.z.coerce.number().min(0).max(100000000),
    }),
  }),
  async (req, res) => {
    // Vérifié avant la création : un compte ne doit pas être créé sans son solde initial
    if (req.user.role !== 'superadmin' && req.body.initial_balance > Number(req.user.balance)) {
      throw badRequest('INSUFFICIENT_BALANCE', 'Solde insuffisant');
    }
    const user = await userService.createUser(req.user, req.body);
    await audit.log(req.user.id, 'user_create', { id: user.id, role: user.role }, req.ip);
    if (req.body.initial_balance > 0) {
      await walletService.deposit(req.user, user.id, req.body.initial_balance, 'Solde initial');
    }
    res.status(201).json(await userService.getUser(user.id));
  }
);

router.get('/:id', validate({ params: s.idParam }), async (req, res) => {
  const user = await userService.getManagedUser(req.user, req.params.id);
  if (user.role === 'player') user.limits = await betService.getLimits(user);
  res.json(user);
});

router.patch(
  '/:id',
  validate({
    params: s.idParam,
    body: s.z.object({
      full_name: s.z.string().max(100).nullable().optional(),
      phone: s.z.string().max(30).nullable().optional(),
      status: s.z.enum(['active', 'blocked']).optional(),
      language: s.z.enum(['fr', 'en', 'ar']).optional(),
      password: s.password.optional(),
    }),
  }),
  async (req, res) => {
    const user = await userService.updateUser(req.user, req.params.id, req.body);
    await audit.log(req.user.id, 'user_update', { id: user.id, fields: Object.keys(req.body) }, req.ip);
    res.json(user);
  }
);

const transferBody = s.z.object({ amount: s.money, note: s.z.string().max(255).optional() });

router.post('/:id/deposit', validate({ params: s.idParam, body: transferBody }), async (req, res) => {
  const tx = await walletService.deposit(req.user, req.params.id, req.body.amount, req.body.note);
  await audit.log(req.user.id, 'deposit', { to: req.params.id, amount: req.body.amount }, req.ip);
  res.json(tx);
});

router.post('/:id/withdraw', validate({ params: s.idParam, body: transferBody }), async (req, res) => {
  const tx = await walletService.withdraw(req.user, req.params.id, req.body.amount, req.body.note);
  await audit.log(req.user.id, 'withdraw', { from: req.params.id, amount: req.body.amount }, req.ip);
  res.json(tx);
});

module.exports = router;

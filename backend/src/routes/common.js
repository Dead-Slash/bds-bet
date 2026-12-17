// Routes partagées par tous les rôles connectés (le filtrage dépend du rôle)
const express = require('express');
const validate = require('../middleware/validate');
const { requireRole } = require('../middleware/auth');
const s = require('./schemas');
const betService = require('../services/betService');
const reportService = require('../services/reportService');
const commissionService = require('../services/commissionService');

const router = express.Router();

const betsQuery = s.z.object({
  status: s.z.enum(['pending', 'won', 'lost', 'refunded', 'cashed_out']).optional(),
  playerId: s.id.optional(),
  adminId: s.id.optional(),
  from: s.date.optional(),
  to: s.date.optional(),
  code: s.z.string().max(20).optional(),
  ...s.pagination,
});

router.get('/bets', validate({ query: betsQuery }), async (req, res) => {
  res.json(await betService.listBets(req.user, req.validQuery));
});

router.get('/bets/:id', validate({ params: s.idParam }), async (req, res) => {
  res.json(await betService.getBet(req.params.id, req.user));
});

router.post(
  '/bets',
  requireRole('player'),
  validate({
    body: s.z.object({
      stake: s.money,
      selections: s.z.array(s.z.object({ oddId: s.id, odds: s.z.coerce.number().positive().optional() })).min(1).max(50),
      acceptOddsChange: s.z.boolean().optional(),
      promotionId: s.id.nullable().optional(),
    }),
  }),
  async (req, res) => res.status(201).json(await betService.placeBet(req.user, req.body))
);

// Cash-out d'un ticket en cours ; expected = montant affiché (refus s'il a baissé entre-temps)
router.post(
  '/bets/:id/cashout',
  requireRole('player'),
  validate({ params: s.idParam, body: s.z.object({ expected: s.z.coerce.number().positive().optional() }) }),
  async (req, res) => res.json(await betService.cashOut(req.user, req.params.id, req.body.expected))
);

router.get('/limits', requireRole('player'), async (req, res) => res.json(await betService.getLimits(req.user)));

router.get(
  '/transactions',
  validate({
    query: s.z.object({
      userId: s.id.optional(),
      type: s.z.enum([
        'deposit', 'withdraw', 'bet', 'win', 'refund', 'cashout', 'commission', 'casino_bet', 'casino_win', 'casino_refund',
      ]).optional(),
      from: s.date.optional(),
      to: s.date.optional(),
      ...s.pagination,
    }),
  }),
  async (req, res) => {
    const q = { ...req.validQuery };
    if (req.user.role === 'player') delete q.userId;
    res.json(await reportService.listTransactions(req.user, q));
  }
);

router.get(
  '/dashboard',
  requireRole('superadmin', 'admin'),
  validate({ query: s.z.object({ from: s.date.optional(), to: s.date.optional() }) }),
  async (req, res) => res.json(await reportService.dashboard(req.user, req.validQuery))
);

// Commissions de l'admin connecté : historique + estimation de la période en cours
router.get('/my-commissions', requireRole('admin'), async (req, res) => {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const end = now.toISOString().slice(0, 10);
  res.json({
    current: { start, end, ...(await commissionService.compute(req.user.id, start, end)) },
    history: await commissionService.list({ adminId: req.user.id }),
  });
});

module.exports = router;

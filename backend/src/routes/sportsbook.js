// Routes publiques du sportsbook : live info, combinés du jour, vérificateur de ticket, coupons réservés, générateur
const express = require('express');
const rateLimit = require('express-rate-limit');
const validate = require('../middleware/validate');
const s = require('./schemas');
const statsService = require('../services/statsService');
const promotionService = require('../services/promotionService');
const sportsbookService = require('../services/sportsbookService');

const router = express.Router();
// Limite les essais de codes (tickets / coupons)
const lookupLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const code = s.z.object({ code: s.z.string().trim().min(4).max(20).regex(/^[a-zA-Z0-9]+$/) });

router.get('/matches/:id/stats', validate({ params: s.idParam }), async (req, res) => {
  res.json(await statsService.getFresh(req.params.id));
});

router.get('/promotions', async (_req, res) => res.json(await promotionService.listPublic()));

router.get('/bets/check/:code', lookupLimiter, validate({ params: code }), async (req, res) => {
  res.json(await sportsbookService.checkBet(req.params.code));
});

router.post(
  '/bookings',
  lookupLimiter,
  validate({ body: s.z.object({ oddIds: s.z.array(s.id).min(1).max(50), promotionId: s.id.nullable().optional() }) }),
  async (req, res) => res.status(201).json(await sportsbookService.book(req.body.oddIds, req.body.promotionId || null))
);

router.get('/bookings/:code', lookupLimiter, validate({ params: code }), async (req, res) => {
  res.json(await sportsbookService.loadBooking(req.params.code));
});

router.get(
  '/generate',
  validate({
    query: s.z.object({
      targetOdds: s.z.coerce.number().min(1.02).max(2200),
      type: s.z.enum(['all', 'prematch', 'live']).default('all'),
      minOdd: s.z.coerce.number().min(1).max(100).default(1.2),
      maxOdd: s.z.coerce.number().min(1).max(100).default(10),
    }),
  }),
  async (req, res) => res.json(await sportsbookService.generateBet(req.validQuery))
);

module.exports = router;

// Routes réservées au superadmin : réglages, limites, gestion des matchs/cotes, commissions
const express = require('express');
const { requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const s = require('./schemas');
const userService = require('../services/userService');
const settingsService = require('../services/settingsService');
const matchService = require('../services/matchService');
const commissionService = require('../services/commissionService');
const settlementService = require('../services/settlementService');
const syncService = require('../services/syncService');
const promotionService = require('../services/promotionService');
const audit = require('../services/auditService');
const casinoService = require('../services/casinoService');
const { query } = require('../config/db');

const router = express.Router();
router.use(requireRole('superadmin'));

// ---- Réglages globaux
router.get('/settings', async (_req, res) => res.json(await settingsService.getAll()));

router.put(
  '/settings',
  validate({
    body: s.z.object({
      currency: s.z.string().min(1).max(10).optional(),
      odds_margin: s.z.coerce.number().min(0).max(0.5).optional(),
      min_stake: s.z.coerce.number().min(0).optional(),
      max_stake: s.z.coerce.number().positive().optional(),
      max_win: s.z.coerce.number().positive().optional(),
      max_selections: s.z.coerce.number().int().min(1).max(50).optional(),
      min_odds: s.z.coerce.number().min(1).optional(),
      live_bet_delay: s.z.coerce.number().int().min(0).max(30).optional(),
      // Combinés du jour boostés
      promo_enabled: s.z.coerce.number().int().min(0).max(1).optional(),
      promo_boost_pct: s.z.coerce.number().min(0).max(500).optional(),
      promo_count: s.z.coerce.number().int().min(1).max(20).optional(),
      promo_legs: s.z.coerce.number().int().min(2).max(10).optional(),
      promo_min_odd: s.z.coerce.number().min(1.01).max(50).optional(),
      promo_max_odd: s.z.coerce.number().min(1.01).max(100).optional(),
      promo_max_stake: s.z.coerce.number().positive().optional(),
      promo_horizon_hours: s.z.coerce.number().int().min(1).max(168).optional(),
      require_real_odds: s.z.coerce.number().int().min(0).max(1).optional(),
      cashout_enabled: s.z.coerce.number().int().min(0).max(1).optional(),
      cashout_margin_pct: s.z.coerce.number().min(0).max(50).optional(),
    }),
  }),
  async (req, res) => {
    const before = await settingsService.getAll();
    const out = await settingsService.update(req.body);
    await audit.log(req.user.id, 'settings_update', req.body, req.ip);
    // Ouvre / ferme immédiatement les marchés concernés
    if (req.body.require_real_odds !== undefined && Number(req.body.require_real_odds) !== Number(before.require_real_odds)) {
      matchService.refreshAllOpen().catch((err) => console.error('refreshAllOpen', err.message));
    }
    res.json(out);
  }
);

// ---- Combinés du jour (Multi bet of the day)
router.get('/promotions', validate({ query: s.z.object({ date: s.date.optional() }) }), async (req, res) => {
  res.json(await promotionService.listAdmin(req.validQuery.date));
});

router.post('/promotions/generate', async (req, res) => {
  const count = await promotionService.generate();
  await audit.log(req.user.id, 'promotions_generate', { count }, req.ip);
  res.json({ count });
});

router.patch(
  '/promotions/:id',
  validate({ params: s.idParam, body: s.z.object({ status: s.z.enum(['active', 'disabled']) }) }),
  async (req, res) => {
    await promotionService.setStatus(req.params.id, req.body.status);
    await audit.log(req.user.id, 'promotion_status', { id: req.params.id, status: req.body.status }, req.ip);
    res.json({ ok: true });
  }
);

// ---- Réglages d'un admin (commission + limites du groupe)
router.put(
  '/admins/:id/settings',
  validate({
    params: s.idParam,
    body: s.z.object({
      commission_mode: s.z.enum(['none', 'stake', 'ggr']),
      commission_rate: s.z.coerce.number().min(0).max(100),
      max_win_group: s.optMoney,
      min_stake: s.optMoney,
      max_stake: s.optMoney,
    }),
  }),
  async (req, res) => {
    const out = await userService.updateAdminSettings(req.params.id, req.body);
    await audit.log(req.user.id, 'admin_settings', { id: req.params.id, ...req.body }, req.ip);
    res.json(out);
  }
);

// ---- Limites individuelles d'un joueur
router.put(
  '/players/:id/limits',
  validate({
    params: s.idParam,
    body: s.z.object({ max_win: s.optMoney, min_stake: s.optMoney, max_stake: s.optMoney }),
  }),
  async (req, res) => {
    const out = await userService.updatePlayerLimits(req.params.id, req.body);
    await audit.log(req.user.id, 'player_limits', { id: req.params.id, ...req.body }, req.ip);
    res.json(out);
  }
);

// ---- Ligues / matchs / cotes
router.get('/leagues', async (_req, res) => res.json(await matchService.listLeagues({ includeInactive: true })));

router.patch(
  '/leagues/:id',
  validate({ params: s.idParam, body: s.z.object({ active: s.z.boolean(), sort_order: s.z.coerce.number().int().optional() }) }),
  async (req, res) => res.json(await matchService.setLeagueActive(req.params.id, req.body.active, req.body.sort_order))
);

router.get(
  '/matches',
  validate({
    query: s.z.object({
      type: s.z.enum(['upcoming', 'live', 'results', 'all']).default('upcoming'),
      leagueId: s.id.optional(),
      date: s.date.optional(),
      search: s.z.string().max(50).optional(),
    }),
  }),
  async (req, res) => res.json(await matchService.listMatches({ ...req.validQuery, includeInactive: true }))
);

router.patch(
  '/matches/:id/betting',
  validate({ params: s.idParam, body: s.z.object({ open: s.z.boolean() }) }),
  async (req, res) => {
    await audit.log(req.user.id, 'match_betting', { id: req.params.id, open: req.body.open }, req.ip);
    res.json(await matchService.setMatchBetting(req.params.id, req.body.open));
  }
);

// Saisie manuelle du résultat (si le fournisseur ne le donne pas) puis règlement
router.post(
  '/matches/:id/result',
  validate({
    params: s.idParam,
    body: s.z.object({
      status: s.z.enum(['finished', 'cancelled']),
      home_score: s.z.coerce.number().int().min(0).max(50).optional(),
      away_score: s.z.coerce.number().int().min(0).max(50).optional(),
    }),
  }),
  async (req, res) => {
    const { status, home_score: h, away_score: a } = req.body;
    await query('UPDATE matches SET status = ?, home_score = ?, away_score = ? WHERE id = ? AND settled = 0', [
      status, status === 'finished' ? h ?? 0 : null, status === 'finished' ? a ?? 0 : null, req.params.id,
    ]);
    await audit.log(req.user.id, 'match_result', { id: req.params.id, ...req.body }, req.ip);
    const settledBets = await settlementService.settleMatch(req.params.id);
    res.json({ match: await matchService.getMatch(req.params.id), settledBets });
  }
);

router.patch(
  '/odds/:id',
  validate({ params: s.idParam, body: s.z.object({ value: s.z.union([s.z.null(), s.z.coerce.number().min(1.01).max(1000)]) }) }),
  async (req, res) => {
    await audit.log(req.user.id, 'odd_override', { id: req.params.id, value: req.body.value }, req.ip);
    res.json(await matchService.setOddManual(req.params.id, req.body.value));
  }
);

router.patch(
  '/markets/:id',
  validate({ params: s.idParam, body: s.z.object({ locked: s.z.boolean() }) }),
  async (req, res) => res.json(await matchService.setMarketLocked(req.params.id, req.body.locked))
);

router.post('/sync', async (_req, res) => {
  const fixtures = await syncService.syncFixtures();
  const live = await syncService.syncLive();
  res.json({ fixtures, live });
});

// ---- Tickets
router.post('/bets/:id/cancel', validate({ params: s.idParam }), async (req, res) => {
  const out = await settlementService.cancelBet(req.params.id);
  await audit.log(req.user.id, 'bet_cancel', { id: req.params.id }, req.ip);
  res.json(out || { ok: false });
});

// ---- Commissions
router.get(
  '/commissions',
  validate({ query: s.z.object({ adminId: s.id.optional(), paid: s.z.enum(['0', '1']).optional() }) }),
  async (req, res) => res.json(await commissionService.list({
    adminId: req.validQuery.adminId, paid: req.validQuery.paid === undefined ? undefined : req.validQuery.paid === '1',
  }))
);

router.post(
  '/commissions/generate',
  validate({ body: s.z.object({ start: s.date, end: s.date }) }),
  async (req, res) => {
    const out = await commissionService.generate(req.body.start, req.body.end);
    await audit.log(req.user.id, 'commission_generate', req.body, req.ip);
    res.json(out);
  }
);

router.post('/commissions/:id/pay', validate({ params: s.idParam }), async (req, res) => {
  const out = await commissionService.pay(req.params.id);
  await audit.log(req.user.id, 'commission_pay', { id: req.params.id }, req.ip);
  res.json(out);
});

// ---- Casino : catalogue et rounds
router.get('/casino/games', async (_req, res) => res.json(await casinoService.adminListGames()));

router.patch(
  '/casino/games/:id',
  validate({
    params: s.idParam,
    body: s.z.object({
      name: s.z.string().trim().min(1).max(100).optional(),
      studio: s.z.string().trim().min(1).max(50).optional(),
      category: s.z.enum(['slots', 'table', 'poker', 'live', 'virtual', 'other']).optional(),
      thumbnail_url: s.z.union([s.z.null(), s.z.string().trim().url().max(255)]).optional(),
      is_new: s.z.boolean().optional(),
      is_top: s.z.boolean().optional(),
      enabled: s.z.boolean().optional(),
      popularity: s.z.coerce.number().int().min(0).max(1000).optional(),
      sort_order: s.z.coerce.number().int().min(-10000).max(10000).optional(),
    }),
  }),
  async (req, res) => {
    const out = await casinoService.adminUpdateGame(req.params.id, req.body);
    await audit.log(req.user.id, 'casino_game', { id: req.params.id, ...req.body }, req.ip);
    res.json(out);
  }
);

router.get(
  '/casino/rounds',
  validate({
    query: s.z.object({
      userId: s.id.optional(),
      gameId: s.id.optional(),
      category: s.z.enum(['slots', 'table', 'poker', 'live', 'virtual', 'other']).optional(),
      from: s.date.optional(),
      to: s.date.optional(),
      ...s.pagination,
    }),
  }),
  async (req, res) => res.json(await casinoService.adminListRounds(req.validQuery))
);

// ---- Journal d'audit
router.get('/audit', validate({ query: s.z.object({ ...s.pagination }) }), async (req, res) => {
  const { page, limit } = req.validQuery;
  const items = await query(
    `SELECT a.*, u.username FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    [limit, (page - 1) * limit]
  );
  const [{ total }] = await query('SELECT COUNT(*) AS total FROM audit_logs');
  res.json({ items, total, page, limit });
});

module.exports = router;

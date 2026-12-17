// Routes publiques : ligues et matchs (consultables sans connexion)
const express = require('express');
const validate = require('../middleware/validate');
const s = require('./schemas');
const matchService = require('../services/matchService');
const settingsService = require('../services/settingsService');

const router = express.Router();

router.get('/leagues', async (_req, res) => res.json(await matchService.listLeagues()));

router.get(
  '/matches',
  validate({
    query: s.z.object({
      type: s.z.enum(['upcoming', 'live', 'results']).default('upcoming'),
      leagueId: s.id.optional(),
      date: s.date.optional(),
      search: s.z.string().max(50).optional(),
      from: s.z.string().datetime({ offset: true }).optional(),
      to: s.z.string().datetime({ offset: true }).optional(),
      limit: s.z.coerce.number().int().min(1).max(500).default(200),
    }),
  }),
  async (req, res) => res.json(await matchService.listMatches(req.validQuery))
);

router.get('/matches/:id', validate({ params: s.idParam }), async (req, res) => {
  res.json(await matchService.getMatch(req.params.id));
});

router.get('/config', async (_req, res) => {
  const g = await settingsService.getAll();
  res.json({ currency: g.currency, maxSelections: g.max_selections, minStake: g.min_stake });
});

module.exports = router;

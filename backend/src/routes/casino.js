// Casino : catalogue public, lancement d'un jeu (joueur connecté), callbacks des fournisseurs
// et fournisseur démo interne.
const express = require('express');
const rateLimit = require('express-rate-limit');
const validate = require('../middleware/validate');
const { requireRole } = require('../middleware/auth');
const s = require('./schemas');
const casinoService = require('../services/casinoService');
const demoProvider = require('../services/demo/demoProvider');

const CATEGORIES = ['top', 'slots', 'table', 'poker', 'live', 'virtual', 'other'];

// ---- Catalogue (public)
const publicRouter = express.Router();

publicRouter.get(
  '/games',
  validate({
    query: s.z.object({
      category: s.z.enum(CATEGORIES).optional(),
      studio: s.z.string().max(50).optional(),
      q: s.z.string().max(50).optional(),
    }),
  }),
  async (req, res) => res.json(await casinoService.listGames(req.validQuery))
);

publicRouter.get(
  '/studios',
  validate({ query: s.z.object({ category: s.z.enum(CATEGORIES).optional() }) }),
  async (req, res) => res.json(await casinoService.listStudios(req.validQuery))
);

// ---- Lancement (joueur connecté)
const playerRouter = express.Router();

playerRouter.post(
  '/launch/:id',
  requireRole('player'),
  validate({ params: s.idParam, body: s.z.object({ lang: s.z.enum(['fr', 'en', 'ar']).optional() }).default({}) }),
  async (req, res) => res.json(await casinoService.launch(req.user, req.params.id, req.body.lang))
);

// ---- Callbacks seamless wallet : authentifiés par la signature du fournisseur (pas de JWT).
// Monté avant express.json global : le corps brut est conservé pour vérifier la signature.
const callbackRouter = express.Router();
callbackRouter.use(rateLimit({ windowMs: 60 * 1000, limit: 6000, standardHeaders: true, legacyHeaders: false }));
callbackRouter.use(express.json({ limit: '50kb', verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));

callbackRouter.post('/:provider/:action', async (req, res) => {
  const out = await casinoService.handleCallback(req.params.provider, req.params.action, {
    headers: req.headers, rawBody: req.rawBody || '', body: req.body || {},
  });
  res.status(out.status).json(out.body);
});

// ---- Fournisseur démo : appelé par les pages de jeu (iframe) avec le jeton de session
const demoRouter = express.Router();
const tokenGame = { token: s.z.string().regex(/^[a-f0-9]{48}$/), game: s.z.string().max(100) };

demoRouter.get('/init', validate({ query: s.z.object(tokenGame) }), async (req, res) => {
  res.json(await demoProvider.init(req.validQuery.token, req.validQuery.game));
});

demoRouter.get('/program', validate({ query: s.z.object(tokenGame) }), async (req, res) => {
  res.json(await demoProvider.program(req.validQuery.token, req.validQuery.game));
});

demoRouter.post(
  '/play',
  validate({
    body: s.z.object({ ...tokenGame, action: s.z.enum(['play', 'deal', 'draw']), params: s.z.record(s.z.string(), s.z.any()).default({}) }),
  }),
  async (req, res) => res.json(await demoProvider.play(req.body.token, req.body.game, req.body.action, req.body.params))
);

module.exports = { publicRouter, playerRouter, callbackRouter, demoRouter };

// Fournisseur démo interne : joue le rôle du serveur de jeux d'un vrai fournisseur.
// Il ne touche jamais au solde directement : chaque mise/gain passe par les callbacks signés de
// casinoService.handleCallback, exactement comme le ferait Pragmatic Play ou un agrégateur.
const crypto = require('crypto');
const { AppError, badRequest, notFound } = require('../../utils/errors');
const { demoGame } = require('../../data/demoCatalog');
const { sign } = require('../../providers/casino/demo');

const ENGINES = {
  slot: require('./engines/slot'),
  roulette: require('./engines/roulette'),
  baccarat: require('./engines/baccarat'),
  videopoker: require('./engines/videopoker'),
  vfootball: require('./engines/vfootball'),
  vrace: require('./engines/vrace'),
  dice: require('./engines/dice'),
  keno: require('./engines/keno'),
};

// Mains de vidéo poker en cours (clé : jeton de session). Perdues au redémarrage : la mise reste
// alors dans un round ouvert, visible dans le superadmin.
const openHands = new Map();
const HAND_TTL_MS = 6 * 60 * 60 * 1000;

// Appel du portefeuille de l'opérateur (en production : requête HTTP signée vers /api/casino-cb/demo/:action)
async function callOperator(action, body) {
  const casinoService = require('../casinoService');
  const rawBody = JSON.stringify(body);
  const res = await casinoService.handleCallback('demo', action, {
    headers: { 'x-demo-signature': sign(rawBody) },
    rawBody,
    body: JSON.parse(rawBody),
  });
  if (res.status !== 200) throw new AppError(res.status, res.body.error.code, null, res.body.error.details);
  return res.body;
}

const newId = (prefix) => `${prefix}${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;

async function resolve(token, gameId) {
  const auth = await callOperator('authenticate', { token });
  if (auth.gameId !== gameId) throw badRequest('GAME_MISMATCH');
  const entry = demoGame(gameId);
  if (!entry) throw notFound('GAME_NOT_FOUND');
  const game = { external_id: gameId, name: entry.name, sym: entry.sym, category: entry.category, engine: entry.engine };
  return { auth, game, engine: ENGINES[entry.engine] };
}

async function init(token, gameId) {
  const { auth, game, engine } = await resolve(token, gameId);
  const hand = openHands.get(token);
  return {
    game: { id: game.external_id, name: game.name, sym: game.sym, category: game.category, engine: game.engine },
    player: { username: auth.username, balance: auth.balance, currency: auth.currency },
    config: engine.config(game),
    openHand: hand && !hand.pending ? { hand: hand.hand, stake: hand.stake } : null,
  };
}

// Programme courant des virtuels (rafraîchi chaque minute par le client)
async function program(token, gameId) {
  const { game, engine } = await resolve(token, gameId);
  if (!engine.program) throw badRequest('NO_PROGRAM');
  return engine.program(game);
}

// Débit de la mise ; si le fournisseur échoue ensuite, il rembourse la mise (comme en production)
async function placeBet(token, stake) {
  const roundId = newId('R');
  const betTx = `${roundId}-b`;
  const { balance } = await callOperator('bet', { token, txId: betTx, roundId, amount: stake });
  return { roundId, betTx, balance };
}

async function settle(token, roundId, betTx, win) {
  try {
    return await callOperator('win', { token, txId: `${roundId}-w`, roundId, amount: win, endRound: true });
  } catch (err) {
    await callOperator('refund', { token, txId: `${roundId}-r`, refTxId: betTx }).catch(() => {});
    throw err;
  }
}

async function play(token, gameId, action, params = {}) {
  const { game, engine } = await resolve(token, gameId);

  if (engine.twoStep) {
    if (action === 'deal') {
      const existing = openHands.get(token);
      if (existing && existing.pending) throw badRequest('HAND_PENDING');
      if (existing) {
        const { balance } = await callOperator('balance', { token });
        return { result: { hand: existing.hand }, stake: existing.stake, balance, resumed: true };
      }
      const { stake, state, result } = engine.deal(params, game);
      openHands.set(token, { pending: true, at: Date.now() }); // bloque un second « deal » simultané
      try {
        const { roundId, betTx, balance } = await placeBet(token, stake);
        openHands.set(token, { ...state, roundId, betTx, at: Date.now() });
        return { result, stake, balance };
      } catch (err) {
        openHands.delete(token);
        throw err;
      }
    }
    if (action === 'draw') {
      const state = openHands.get(token);
      if (!state || state.pending) throw badRequest('NO_OPEN_HAND');
      const { win, result } = engine.draw(state, params, game);
      openHands.delete(token);
      const { balance } = await settle(token, state.roundId, state.betTx, win);
      return { result, win, balance };
    }
    throw badRequest('UNKNOWN_ACTION');
  }

  if (action !== 'play') throw badRequest('UNKNOWN_ACTION');
  const stake = engine.stake(params, game); // valide la mise avant tout débit
  const { roundId, betTx } = await placeBet(token, stake);
  let outcome;
  try {
    outcome = engine.play(params, game);
  } catch (err) {
    await callOperator('refund', { token, txId: `${roundId}-r`, refTxId: betTx });
    throw err;
  }
  const { balance } = await settle(token, roundId, betTx, outcome.win);
  return { result: outcome.result, win: outcome.win, stake, balance };
}

// Ménage des mains abandonnées
setInterval(() => {
  const limit = Date.now() - HAND_TTL_MS;
  for (const [k, v] of openHands) if (v.at < limit) openHands.delete(k);
}, 30 * 60 * 1000).unref();

module.exports = { init, program, play, ENGINES };

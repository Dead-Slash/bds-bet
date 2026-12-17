// Adaptateur du fournisseur démo interne (services/demo). Il suit le même schéma qu'un vrai fournisseur :
// callbacks JSON signés en HMAC-SHA256 (en-tête X-Demo-Signature) sur le corps brut de la requête.
const crypto = require('crypto');
const { z } = require('zod');
const env = require('../../config/env');
const { badRequest, unauthorized } = require('../../utils/errors');

const sign = (rawBody) => crypto.createHmac('sha256', env.casino.demoSecret).update(rawBody).digest('hex');

function verifyCallback(req) {
  const got = String(req.headers['x-demo-signature'] || '');
  const expected = sign(req.rawBody || '');
  const ok = got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
  if (!ok) throw unauthorized('BAD_SIGNATURE');
}

const txId = z.string().min(1).max(100);
const SCHEMAS = {
  authenticate: z.object({ token: z.string().min(1).max(64) }),
  balance: z.object({ token: z.string().min(1).max(64) }),
  bet: z.object({ token: z.string().min(1).max(64), txId, roundId: txId, amount: z.number().positive() }),
  win: z.object({
    token: z.string().min(1).max(64), txId, roundId: txId, amount: z.number().min(0), endRound: z.boolean().default(true),
  }),
  refund: z.object({ token: z.string().min(1).max(64), txId, refTxId: txId }),
};

function mapCallback(action, req) {
  const schema = SCHEMAS[action];
  if (!schema) throw badRequest('UNKNOWN_ACTION');
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw badRequest('VALIDATION_ERROR', 'Données invalides', parsed.error.issues);
  return { action, ...parsed.data };
}

function launchUrl({ game, session, lang }) {
  const q = new URLSearchParams({ token: session.token, game: game.external_id, lang: lang || 'fr' });
  return `${env.publicApiUrl}/demo-games/?${q}`;
}

const reply = (result) => ({ status: 200, body: result });
const replyError = (err) => ({
  status: err.status || 500,
  body: { error: { code: err.code || 'SERVER_ERROR', details: err.details } },
});

module.exports = { name: 'demo', sign, verifyCallback, mapCallback, launchUrl, reply, replyError };

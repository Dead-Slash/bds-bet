// Registre des fournisseurs de jeux casino (seamless wallet).
// Chaque adaptateur traduit le protocole de son fournisseur vers le format commun de casinoService :
//   launchUrl({ game, session, lang })   URL de l'iframe du jeu
//   verifyCallback(req)                 contrôle la signature du callback (lève une erreur 401 sinon)
//   mapCallback(action, req)            { action, token, txId, roundId, amount, refTxId, endRound }
//   reply(result) / replyError(err)     { status, body } dans le format attendu par le fournisseur
// Pour brancher Pragmatic Play ou un agrégateur : ajouter son fichier ici, puis l'activer via CASINO_PROVIDERS.
const env = require('../../config/env');
const { notFound } = require('../../utils/errors');

const ADAPTERS = {
  demo: require('./demo'),
};

const enabledProviders = () => env.casino.providers.filter((name) => ADAPTERS[name]);

function getProvider(name) {
  if (!ADAPTERS[name] || !env.casino.providers.includes(name)) throw notFound('PROVIDER_NOT_FOUND');
  return ADAPTERS[name];
}

module.exports = { getProvider, enabledProviders };

const env = require('../config/env');

const providers = {
  espn: () => require('./espn'),
  footballdata: () => require('./footballData'),
  mock: () => require('./mock'),
  apifootball: () => require('./apiFootball'),
};

function getProvider() {
  const factory = providers[env.provider];
  if (!factory) throw new Error(`Fournisseur inconnu : ${env.provider}`);
  return factory();
}

module.exports = { getProvider };

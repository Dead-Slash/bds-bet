const cron = require('node-cron');
const syncService = require('../services/syncService');
const settlementService = require('../services/settlementService');
const commissionService = require('../services/commissionService');
const promotionService = require('../services/promotionService');
const settingsService = require('../services/settingsService');

// Empêche le chevauchement d'une tâche avec sa propre exécution précédente
function guarded(name, fn) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch (err) {
      console.error(`[job:${name}]`, err.message);
    } finally {
      running = false;
    }
  };
}

function start() {
  const fixtures = guarded('fixtures', syncService.syncFixtures);
  const live = guarded('live', syncService.syncLive);
  const settle = guarded('settle', settlementService.settlePending);
  const monthlyCommissions = guarded('commissions', async () => {
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    await commissionService.generate(start.toISOString().slice(0, 10), end.toISOString().slice(0, 10));
  });

  cron.schedule('*/10 * * * *', fixtures);        // calendrier + cotes pré-match
  cron.schedule('*/30 * * * * *', live);          // scores live + cotes live
  cron.schedule('*/5 * * * *', settle);           // rattrapage des règlements
  cron.schedule('0 2 1 * *', monthlyCommissions); // commissions du mois précédent (non payées)
  // Combinés du jour boostés, seulement si le superadmin les a activés
  cron.schedule('5 0 * * *', guarded('promotions', async () => {
    if ((await settingsService.getAll()).promo_enabled) await promotionService.generate();
  }));

  // Premier passage au démarrage
  fixtures().then(live);
}

module.exports = { start };

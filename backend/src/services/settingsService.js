const { query } = require('../config/db');

const NUMERIC = new Set([
  'odds_margin', 'min_stake', 'max_stake', 'max_win', 'max_selections',
  'min_odds', 'live_bet_delay', 'odds_change_tolerance',
  'promo_enabled', 'promo_boost_pct', 'promo_count', 'promo_legs', 'promo_min_odd', 'promo_max_odd',
  'promo_max_stake', 'promo_horizon_hours', 'require_real_odds', 'cashout_enabled', 'cashout_margin_pct',
]);

let cache = null;
let cacheAt = 0;

async function getAll() {
  if (cache && Date.now() - cacheAt < 30_000) return cache;
  const rows = await query('SELECT `key`, `value` FROM global_settings');
  const out = {};
  for (const r of rows) out[r.key] = NUMERIC.has(r.key) ? Number(r.value) : r.value;
  cache = out;
  cacheAt = Date.now();
  return out;
}

async function update(values) {
  for (const [key, value] of Object.entries(values)) {
    await query(
      'INSERT INTO global_settings (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)',
      [key, String(value)]
    );
  }
  cache = null;
  return getAll();
}

module.exports = { getAll, update };

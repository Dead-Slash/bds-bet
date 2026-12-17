// Met à jour une base existante sans perdre de données (idempotent : peut être relancé sans risque).
// Usage : npm run migrate
const { query, pool } = require('../config/db');
const env = require('../config/env');
const { seedDemoGames } = require('../data/demoCatalog');

async function tableExists(name) {
  const rows = await query('SELECT 1 FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', [env.db.database, name]);
  return rows.length > 0;
}

async function columnExists(table, column) {
  const rows = await query(
    'SELECT 1 FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?',
    [env.db.database, table, column]
  );
  return rows.length > 0;
}

const STEPS = [
  // --- Page paris sportifs (live info, combinés du jour, coupons réservés)
  async () => {
    if (!(await columnExists('bets', 'promotion_id'))) {
      await query('ALTER TABLE bets ADD COLUMN promotion_id INT UNSIGNED NULL AFTER settled_at, ADD COLUMN boost_pct DECIMAL(5,2) NULL AFTER promotion_id');
      return 'bets.promotion_id / boost_pct';
    }
  },
  async () => {
    if (await tableExists('match_stats')) return;
    await query(`CREATE TABLE match_stats (
      match_id INT UNSIGNED PRIMARY KEY, stats JSON NOT NULL, events JSON NOT NULL,
      home_color VARCHAR(7) NULL, away_color VARCHAR(7) NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_ms_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`);
    return 'match_stats';
  },
  async () => {
    if (await tableExists('promotions')) return;
    await query(`CREATE TABLE promotions (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, promo_date DATE NOT NULL, boost_pct DECIMAL(5,2) NOT NULL,
      status ENUM('active','disabled') NOT NULL DEFAULT 'active', created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_promo_date (promo_date, status)
    ) ENGINE=InnoDB`);
    await query(`CREATE TABLE promotion_selections (
      promotion_id INT UNSIGNED NOT NULL, odd_id INT UNSIGNED NOT NULL, PRIMARY KEY (promotion_id, odd_id),
      CONSTRAINT fk_ps_promo FOREIGN KEY (promotion_id) REFERENCES promotions(id) ON DELETE CASCADE,
      CONSTRAINT fk_ps_odd FOREIGN KEY (odd_id) REFERENCES odds(id)
    ) ENGINE=InnoDB`);
    return 'promotions / promotion_selections';
  },
  async () => {
    if (await tableExists('booked_slips')) return;
    await query(`CREATE TABLE booked_slips (
      code VARCHAR(10) PRIMARY KEY, odd_ids JSON NOT NULL, promotion_id INT UNSIGNED NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at DATETIME NOT NULL, INDEX idx_bk_exp (expires_at)
    ) ENGINE=InnoDB`);
    return 'booked_slips';
  },
  async () => {
    if (!(await columnExists('matches', 'real_odds'))) {
      await query('ALTER TABLE matches ADD COLUMN real_odds TINYINT(1) NOT NULL DEFAULT 0 AFTER betting_open');
      return 'matches.real_odds';
    }
  },
  async () => {
    const res = await query("INSERT IGNORE INTO global_settings (`key`, `value`) VALUES ('require_real_odds','0')");
    if (res.affectedRows) return 'réglage require_real_odds';
  },
  async () => {
    // INSERT IGNORE : ne remplace jamais un réglage déjà modifié par le superadmin
    const res = await query(`INSERT IGNORE INTO global_settings (\`key\`, \`value\`) VALUES
      ('promo_enabled','0'), ('promo_boost_pct','20'), ('promo_count','6'), ('promo_legs','3'),
      ('promo_min_odd','1.30'), ('promo_max_odd','2.20'), ('promo_max_stake','200'), ('promo_horizon_hours','48')`);
    if (res.affectedRows) return `réglages promo (${res.affectedRows})`;
  },
  // --- Cash-out
  async () => {
    const [col] = await query(
      "SELECT column_type AS ct FROM information_schema.columns WHERE table_schema = ? AND table_name = 'bets' AND column_name = 'status'",
      [env.db.database]
    );
    if (col.ct.includes('cashed_out')) return;
    await query("ALTER TABLE bets MODIFY status ENUM('pending','won','lost','refunded','cashed_out') NOT NULL DEFAULT 'pending'");
    await query("ALTER TABLE transactions MODIFY type ENUM('deposit','withdraw','bet','win','refund','cashout','commission') NOT NULL");
    return 'bets.status / transactions.type : cash-out';
  },
  async () => {
    const res = await query("INSERT IGNORE INTO global_settings (`key`, `value`) VALUES ('cashout_enabled','1')");
    if (res.affectedRows) return 'réglage cash-out';
  },
  async () => {
    // Retenue cash-out exprimée en % (ancien réglage cashout_margin en fraction : 0.05 => 5)
    const [old] = await query("SELECT `value` FROM global_settings WHERE `key` = 'cashout_margin'");
    const pct = old ? String(Math.round(Number(old.value) * 10000) / 100) : '5';
    const res = await query("INSERT IGNORE INTO global_settings (`key`, `value`) VALUES ('cashout_margin_pct', ?)", [pct]);
    await query("DELETE FROM global_settings WHERE `key` = 'cashout_margin'");
    if (res.affectedRows) return `réglage cashout_margin_pct (${pct} %)`;
  },
  // --- Casino (seamless wallet)
  async () => {
    if (await columnExists('transactions', 'ref_casino_round_id')) return;
    await query(`ALTER TABLE transactions
      MODIFY type ENUM('deposit','withdraw','bet','win','refund','cashout','commission','casino_bet','casino_win','casino_refund') NOT NULL,
      ADD COLUMN ref_casino_round_id BIGINT UNSIGNED NULL AFTER ref_bet_id`);
    return 'transactions : types casino / ref_casino_round_id';
  },
  async () => {
    if (await tableExists('casino_games')) return;
    // Même définition que database/schema.sql
    await query(`CREATE TABLE casino_games (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, provider VARCHAR(30) NOT NULL, external_id VARCHAR(100) NOT NULL,
      studio VARCHAR(50) NOT NULL, name VARCHAR(100) NOT NULL,
      category ENUM('slots','table','poker','live','virtual','other') NOT NULL,
      thumbnail_url VARCHAR(255) NULL, sym VARCHAR(16) NULL, color1 VARCHAR(7) NULL, color2 VARCHAR(7) NULL,
      is_new TINYINT(1) NOT NULL DEFAULT 0, is_top TINYINT(1) NOT NULL DEFAULT 0, popularity INT NOT NULL DEFAULT 0,
      sort_order INT NOT NULL DEFAULT 0, enabled TINYINT(1) NOT NULL DEFAULT 1, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cg (provider, external_id), INDEX idx_cg_cat (category, enabled)
    ) ENGINE=InnoDB`);
    await query(`CREATE TABLE casino_sessions (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, token CHAR(48) NOT NULL UNIQUE, user_id INT UNSIGNED NOT NULL,
      game_id INT UNSIGNED NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at DATETIME NOT NULL,
      CONSTRAINT fk_cs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_cs_game FOREIGN KEY (game_id) REFERENCES casino_games(id) ON DELETE CASCADE,
      INDEX idx_cs_exp (expires_at)
    ) ENGINE=InnoDB`);
    await query(`CREATE TABLE casino_rounds (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, provider VARCHAR(30) NOT NULL, round_id VARCHAR(100) NOT NULL,
      user_id INT UNSIGNED NOT NULL, game_id INT UNSIGNED NOT NULL,
      total_bet DECIMAL(15,2) NOT NULL DEFAULT 0, total_win DECIMAL(15,2) NOT NULL DEFAULT 0,
      status ENUM('open','closed','refunded') NOT NULL DEFAULT 'open',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cr (provider, round_id),
      CONSTRAINT fk_cr_user FOREIGN KEY (user_id) REFERENCES users(id),
      CONSTRAINT fk_cr_game FOREIGN KEY (game_id) REFERENCES casino_games(id),
      INDEX idx_cr_user (user_id, created_at), INDEX idx_cr_created (created_at)
    ) ENGINE=InnoDB`);
    await query(`CREATE TABLE casino_tx (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, provider VARCHAR(30) NOT NULL, provider_tx_id VARCHAR(100) NOT NULL,
      round_id BIGINT UNSIGNED NULL, user_id INT UNSIGNED NOT NULL, type ENUM('bet','win','refund') NOT NULL,
      amount DECIMAL(15,2) NOT NULL, ref_tx_id VARCHAR(100) NULL, refunded TINYINT(1) NOT NULL DEFAULT 0,
      balance_after DECIMAL(15,2) NOT NULL, transaction_id BIGINT UNSIGNED NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ctx (provider, provider_tx_id), INDEX idx_ctx_round (round_id)
    ) ENGINE=InnoDB`);
    return 'casino_games / casino_sessions / casino_rounds / casino_tx';
  },
  async () => {
    const n = await seedDemoGames(query);
    if (n) return `jeux casino démo (${n})`;
  },
];

async function main() {
  for (const step of STEPS) {
    const done = await step();
    if (done) console.log(`✔ ${done}`);
  }
  console.log(`Base ${env.db.database} à jour.`);
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});

-- BDSBET - Schéma de base de données (MySQL 8 / MariaDB 10.4+)
CREATE DATABASE IF NOT EXISTS bdsbet CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE bdsbet;

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS casino_tx, casino_rounds, casino_sessions, casino_games, audit_logs, commissions, booked_slips, promotion_selections, promotions, match_stats,
  bet_selections, bets, odds, markets, matches,
  teams, leagues, transactions, player_limits, admin_settings, global_settings, refresh_tokens, users;
SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------- Utilisateurs
CREATE TABLE users (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role          ENUM('superadmin','admin','player') NOT NULL,
  parent_id     INT UNSIGNED NULL,
  full_name     VARCHAR(100) NULL,
  phone         VARCHAR(30)  NULL,
  balance       DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  status        ENUM('active','blocked') NOT NULL DEFAULT 'active',
  language      ENUM('fr','en','ar') NOT NULL DEFAULT 'fr',
  last_login_at DATETIME NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_parent FOREIGN KEY (parent_id) REFERENCES users(id) ON DELETE RESTRICT,
  INDEX idx_users_role (role),
  INDEX idx_users_parent (parent_id)
) ENGINE=InnoDB;

CREATE TABLE refresh_tokens (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     INT UNSIGNED NOT NULL,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expires_at  DATETIME NOT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Réglages propres à chaque admin (s'appliquent à son groupe de joueurs)
CREATE TABLE admin_settings (
  admin_id         INT UNSIGNED PRIMARY KEY,
  commission_mode  ENUM('none','stake','ggr') NOT NULL DEFAULT 'none',
  commission_rate  DECIMAL(5,2) NOT NULL DEFAULT 0.00,   -- en %
  max_win_group    DECIMAL(15,2) NULL,                    -- limite de gain par ticket pour le groupe
  min_stake        DECIMAL(15,2) NULL,
  max_stake        DECIMAL(15,2) NULL,
  CONSTRAINT fk_as_admin FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Limites individuelles fixées par le superadmin (prioritaires)
CREATE TABLE player_limits (
  player_id   INT UNSIGNED PRIMARY KEY,
  max_win     DECIMAL(15,2) NULL,
  min_stake   DECIMAL(15,2) NULL,
  max_stake   DECIMAL(15,2) NULL,
  CONSTRAINT fk_pl_player FOREIGN KEY (player_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE global_settings (
  `key`   VARCHAR(50) PRIMARY KEY,
  `value` VARCHAR(255) NOT NULL
) ENGINE=InnoDB;

-- Journal financier immuable
CREATE TABLE transactions (
  id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  type                ENUM('deposit','withdraw','bet','win','refund','cashout','commission',
                           'casino_bet','casino_win','casino_refund') NOT NULL,
  from_user_id        INT UNSIGNED NULL,
  to_user_id          INT UNSIGNED NULL,
  amount              DECIMAL(15,2) NOT NULL,
  from_balance_before DECIMAL(15,2) NULL,
  from_balance_after  DECIMAL(15,2) NULL,
  to_balance_before   DECIMAL(15,2) NULL,
  to_balance_after    DECIMAL(15,2) NULL,
  ref_bet_id          BIGINT UNSIGNED NULL,
  ref_casino_round_id BIGINT UNSIGNED NULL,       -- round casino (casino_rounds.id)
  created_by          INT UNSIGNED NULL,
  note                VARCHAR(255) NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_tx_from FOREIGN KEY (from_user_id) REFERENCES users(id),
  CONSTRAINT fk_tx_to   FOREIGN KEY (to_user_id)   REFERENCES users(id),
  INDEX idx_tx_from (from_user_id, created_at),
  INDEX idx_tx_to (to_user_id, created_at),
  INDEX idx_tx_type (type)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------- Football
CREATE TABLE leagues (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider    VARCHAR(30) NOT NULL,
  external_id VARCHAR(50) NOT NULL,
  name        VARCHAR(120) NOT NULL,
  country     VARCHAR(80) NULL,
  logo        VARCHAR(255) NULL,
  active      TINYINT(1) NOT NULL DEFAULT 1,
  sort_order  INT NOT NULL DEFAULT 100,
  UNIQUE KEY uq_league_ext (provider, external_id)
) ENGINE=InnoDB;

CREATE TABLE teams (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider    VARCHAR(30) NOT NULL,
  external_id VARCHAR(50) NOT NULL,
  name        VARCHAR(120) NOT NULL,
  logo        VARCHAR(255) NULL,
  attack      DECIMAL(5,3) NOT NULL DEFAULT 1.000,  -- force offensive (moteur de cotes)
  defense     DECIMAL(5,3) NOT NULL DEFAULT 1.000,  -- faiblesse défensive (1 = moyenne)
  UNIQUE KEY uq_team_ext (provider, external_id)
) ENGINE=InnoDB;

CREATE TABLE matches (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider      VARCHAR(30) NOT NULL,
  external_id   VARCHAR(50) NOT NULL,
  league_id     INT UNSIGNED NOT NULL,
  home_team_id  INT UNSIGNED NOT NULL,
  away_team_id  INT UNSIGNED NOT NULL,
  start_time    DATETIME NOT NULL,
  status        ENUM('scheduled','live','halftime','finished','cancelled','postponed') NOT NULL DEFAULT 'scheduled',
  minute        SMALLINT NULL,
  home_score    TINYINT UNSIGNED NULL,
  away_score    TINYINT UNSIGNED NULL,
  ht_home_score TINYINT UNSIGNED NULL,
  ht_away_score TINYINT UNSIGNED NULL,
  lambda_home   DECIMAL(4,2) NULL,              -- buts attendus (moteur de cotes)
  lambda_away   DECIMAL(4,2) NULL,
  betting_open  TINYINT(1) NOT NULL DEFAULT 1,
  real_odds     TINYINT(1) NOT NULL DEFAULT 0,   -- coté par un vrai bookmaker (fournisseur)
  settled       TINYINT(1) NOT NULL DEFAULT 0,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_match_ext (provider, external_id),
  CONSTRAINT fk_m_league FOREIGN KEY (league_id) REFERENCES leagues(id),
  CONSTRAINT fk_m_home FOREIGN KEY (home_team_id) REFERENCES teams(id),
  CONSTRAINT fk_m_away FOREIGN KEY (away_team_id) REFERENCES teams(id),
  INDEX idx_m_status_time (status, start_time)
) ENGINE=InnoDB;

-- type: 1x2 | double_chance | over_under | btts ; line: ex 2.5 pour over_under
CREATE TABLE markets (
  id        INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  match_id  INT UNSIGNED NOT NULL,
  type      VARCHAR(30) NOT NULL,
  line      DECIMAL(4,2) NOT NULL DEFAULT 0.00,
  status    ENUM('open','suspended','settled') NOT NULL DEFAULT 'open',
  locked    TINYINT(1) NOT NULL DEFAULT 0,   -- suspension manuelle par le superadmin
  CONSTRAINT fk_mk_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  UNIQUE KEY uq_market (match_id, type, line)
) ENGINE=InnoDB;

-- selection: 1 | X | 2 | 1X | 12 | X2 | over | under | yes | no
CREATE TABLE odds (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  market_id       INT UNSIGNED NOT NULL,
  selection       VARCHAR(10) NOT NULL,
  value           DECIMAL(7,2) NOT NULL,
  manual_override TINYINT(1) NOT NULL DEFAULT 0,
  result          ENUM('pending','won','lost','void') NOT NULL DEFAULT 'pending',
  updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_o_market FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE,
  UNIQUE KEY uq_odd (market_id, selection)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------- Paris
CREATE TABLE bets (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code          VARCHAR(20) NOT NULL UNIQUE,
  player_id     INT UNSIGNED NOT NULL,
  admin_id      INT UNSIGNED NOT NULL,
  type          ENUM('single','combo') NOT NULL,
  stake         DECIMAL(15,2) NOT NULL,
  total_odds    DECIMAL(10,2) NOT NULL,
  potential_win DECIMAL(15,2) NOT NULL,
  payout        DECIMAL(15,2) NULL,
  is_live       TINYINT(1) NOT NULL DEFAULT 0,
  status        ENUM('pending','won','lost','refunded','cashed_out') NOT NULL DEFAULT 'pending',
  placed_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  settled_at    DATETIME NULL,
  promotion_id  INT UNSIGNED NULL,               -- combiné du jour boosté
  boost_pct     DECIMAL(5,2) NULL,              -- boost appliqué à la cote (%)
  CONSTRAINT fk_b_player FOREIGN KEY (player_id) REFERENCES users(id),
  CONSTRAINT fk_b_admin FOREIGN KEY (admin_id) REFERENCES users(id),
  INDEX idx_b_player (player_id, placed_at),
  INDEX idx_b_admin (admin_id, placed_at),
  INDEX idx_b_status (status)
) ENGINE=InnoDB;

CREATE TABLE bet_selections (
  id                BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bet_id            BIGINT UNSIGNED NOT NULL,
  match_id          INT UNSIGNED NOT NULL,
  market_id         INT UNSIGNED NOT NULL,
  odd_id            INT UNSIGNED NOT NULL,
  selection         VARCHAR(10) NOT NULL,
  odds_at_placement DECIMAL(7,2) NOT NULL,
  status            ENUM('pending','won','lost','void') NOT NULL DEFAULT 'pending',
  CONSTRAINT fk_bs_bet FOREIGN KEY (bet_id) REFERENCES bets(id) ON DELETE CASCADE,
  CONSTRAINT fk_bs_match FOREIGN KEY (match_id) REFERENCES matches(id),
  CONSTRAINT fk_bs_market FOREIGN KEY (market_id) REFERENCES markets(id),
  CONSTRAINT fk_bs_odd FOREIGN KEY (odd_id) REFERENCES odds(id),
  INDEX idx_bs_match (match_id)
) ENGINE=InnoDB;

-- Statistiques live d'un match (fournisseur) : stats par équipe + derniers événements
CREATE TABLE match_stats (
  match_id    INT UNSIGNED PRIMARY KEY,
  stats       JSON NOT NULL,                     -- { home: {...}, away: {...} }
  events      JSON NOT NULL,                     -- [{ type, side, minute, text, x, y }]
  home_color  VARCHAR(7) NULL,
  away_color  VARCHAR(7) NULL,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ms_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- « Multi bet of the day » : combinés boostés générés chaque jour (désactivés par défaut, voir global_settings promo_*)
CREATE TABLE promotions (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  promo_date  DATE NOT NULL,
  boost_pct   DECIMAL(5,2) NOT NULL,
  status      ENUM('active','disabled') NOT NULL DEFAULT 'active',
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_promo_date (promo_date, status)
) ENGINE=InnoDB;

CREATE TABLE promotion_selections (
  promotion_id INT UNSIGNED NOT NULL,
  odd_id       INT UNSIGNED NOT NULL,
  PRIMARY KEY (promotion_id, odd_id),
  CONSTRAINT fk_ps_promo FOREIGN KEY (promotion_id) REFERENCES promotions(id) ON DELETE CASCADE,
  CONSTRAINT fk_ps_odd FOREIGN KEY (odd_id) REFERENCES odds(id)
) ENGINE=InnoDB;

-- Coupons réservés (« Booked bets ») : un numéro qui recharge les sélections dans le coupon
CREATE TABLE booked_slips (
  code         VARCHAR(10) PRIMARY KEY,
  odd_ids      JSON NOT NULL,
  promotion_id INT UNSIGNED NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   DATETIME NOT NULL,
  INDEX idx_bk_exp (expires_at)
) ENGINE=InnoDB;

CREATE TABLE commissions (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  admin_id     INT UNSIGNED NOT NULL,
  period_start DATE NOT NULL,
  period_end   DATE NOT NULL,
  mode         ENUM('stake','ggr') NOT NULL,
  base_amount  DECIMAL(15,2) NOT NULL,
  rate         DECIMAL(5,2) NOT NULL,
  amount       DECIMAL(15,2) NOT NULL,
  paid         TINYINT(1) NOT NULL DEFAULT 0,
  paid_at      DATETIME NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_c_admin FOREIGN KEY (admin_id) REFERENCES users(id),
  UNIQUE KEY uq_comm_period (admin_id, period_start, period_end)
) ENGINE=InnoDB;

CREATE TABLE audit_logs (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_id   INT UNSIGNED NULL,
  action     VARCHAR(60) NOT NULL,
  payload    TEXT NULL,
  ip         VARCHAR(45) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_al_actor (actor_id, created_at)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------- Casino (seamless wallet)
-- Catalogue : un jeu = un fournisseur (adaptateur backend) + son identifiant chez ce fournisseur
CREATE TABLE casino_games (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider      VARCHAR(30) NOT NULL,              -- adaptateur backend : demo, pragmatic…
  external_id   VARCHAR(100) NOT NULL,             -- identifiant du jeu chez le fournisseur
  studio        VARCHAR(50) NOT NULL,              -- éditeur affiché dans le filtre (Pragmatic Play, Amatic…)
  name          VARCHAR(100) NOT NULL,
  category      ENUM('slots','table','poker','live','virtual','other') NOT NULL,
  thumbnail_url VARCHAR(255) NULL,                 -- NULL : visuel généré (dégradé + symbole)
  sym           VARCHAR(16) NULL,
  color1        VARCHAR(7) NULL,
  color2        VARCHAR(7) NULL,
  is_new        TINYINT(1) NOT NULL DEFAULT 0,
  is_top        TINYINT(1) NOT NULL DEFAULT 0,
  popularity    INT NOT NULL DEFAULT 0,
  sort_order    INT NOT NULL DEFAULT 0,
  enabled       TINYINT(1) NOT NULL DEFAULT 1,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cg (provider, external_id),
  INDEX idx_cg_cat (category, enabled)
) ENGINE=InnoDB;

-- Session de jeu : jeton transmis au fournisseur au lancement, qu'il renvoie à chaque callback
CREATE TABLE casino_sessions (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  token      CHAR(48) NOT NULL UNIQUE,
  user_id    INT UNSIGNED NOT NULL,
  game_id    INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  CONSTRAINT fk_cs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_cs_game FOREIGN KEY (game_id) REFERENCES casino_games(id) ON DELETE CASCADE,
  INDEX idx_cs_exp (expires_at)
) ENGINE=InnoDB;

CREATE TABLE casino_rounds (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider   VARCHAR(30) NOT NULL,
  round_id   VARCHAR(100) NOT NULL,              -- identifiant du round chez le fournisseur
  user_id    INT UNSIGNED NOT NULL,
  game_id    INT UNSIGNED NOT NULL,
  total_bet  DECIMAL(15,2) NOT NULL DEFAULT 0,
  total_win  DECIMAL(15,2) NOT NULL DEFAULT 0,
  status     ENUM('open','closed','refunded') NOT NULL DEFAULT 'open',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cr (provider, round_id),
  CONSTRAINT fk_cr_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_cr_game FOREIGN KEY (game_id) REFERENCES casino_games(id),
  INDEX idx_cr_user (user_id, created_at),
  INDEX idx_cr_created (created_at)
) ENGINE=InnoDB;

-- Mouvements reçus du fournisseur : garantit l'idempotence (un même tx_id n'est jamais rejoué)
CREATE TABLE casino_tx (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider       VARCHAR(30) NOT NULL,
  provider_tx_id VARCHAR(100) NOT NULL,
  round_id       BIGINT UNSIGNED NULL,
  user_id        INT UNSIGNED NOT NULL,
  type           ENUM('bet','win','refund') NOT NULL,
  amount         DECIMAL(15,2) NOT NULL,
  ref_tx_id      VARCHAR(100) NULL,               -- remboursement : tx_id de la mise annulée
  refunded       TINYINT(1) NOT NULL DEFAULT 0,   -- mise déjà remboursée
  balance_after  DECIMAL(15,2) NOT NULL,
  transaction_id BIGINT UNSIGNED NULL,            -- ligne de transactions correspondante
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ctx (provider, provider_tx_id),
  INDEX idx_ctx_round (round_id)
) ENGINE=InnoDB;

-- BDSBET - Données initiales
USE bdsbet;

-- Superadmin par défaut : superadmin / superadmin123 (à changer après la première connexion)
INSERT INTO users (username, password_hash, role, full_name, balance)
VALUES ('superadmin', '$2b$10$vemyWRiM9MpTndFSN2YR7ua07W/pek/8cz0gmIynZn./fPn24FBnG', 'superadmin', 'Super Admin', 0.00);

INSERT INTO global_settings (`key`, `value`) VALUES
  ('currency', 'TND'),
  ('odds_margin', '0.07'),        -- marge bookmaker appliquée par le moteur de cotes
  ('min_stake', '1'),
  ('max_stake', '5000'),
  ('max_win', '50000'),           -- gain max global par ticket
  ('max_selections', '20'),
  ('min_odds', '1.05'),
  ('live_bet_delay', '5'),        -- secondes avant acceptation d'un pari live
  ('odds_change_tolerance', '0'), -- 0 = refus si la cote a changé
  ('promo_enabled', '0'),         -- combinés du jour boostés : désactivés par défaut
  ('promo_boost_pct', '20'),      -- boost de la cote totale (%)
  ('promo_count', '6'),           -- nombre de combinés par jour
  ('promo_legs', '3'),            -- sélections par combiné
  ('promo_min_odd', '1.30'),      -- cote min / max de chaque sélection
  ('promo_max_odd', '2.20'),
  ('promo_max_stake', '200'),     -- mise max sur un combiné boosté
  ('promo_horizon_hours', '48'),  -- matchs commençant dans les N prochaines heures
  ('require_real_odds', '0'),     -- 1 = paris fermés sur les matchs sans cotes de bookmaker réelles
  ('cashout_enabled', '1'),       -- cash-out des tickets en cours
  ('cashout_margin_pct', '5');    -- retenue sur la valeur de cash-out, en % (tickets avec un match en direct uniquement)

require('dotenv').config({ quiet: true });

const env = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  // Cookie de session « secure » (HTTPS seulement) : true en production, sauf COOKIE_SECURE=false (site en HTTP)
  cookieSecure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : (process.env.NODE_ENV || 'development') === 'production',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:3000',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'bdsbet',
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'dev_access',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev_refresh',
    accessExpires: process.env.JWT_ACCESS_EXPIRES || '15m',
    refreshDays: Number(process.env.JWT_REFRESH_DAYS || 7),
  },
  provider: process.env.FIXTURE_PROVIDER || 'espn',
  footballDataKey: process.env.FOOTBALLDATA_KEY || '',
  apiFootball: {
    key: process.env.APIFOOTBALL_KEY || '',
    days: Number(process.env.APIFOOTBALL_DAYS || 3),        // jours de calendrier à venir
    bookmaker: Number(process.env.APIFOOTBALL_BOOKMAKER || 8), // 8 = Bet365
  },
  leagues: (process.env.LEAGUES || '').split(',').map((s) => s.trim()).filter(Boolean),
  disableJobs: process.env.DISABLE_JOBS === '1',
  casino: {
    // Adaptateurs de jeux actifs (providers/casino) : demo, puis pragmatic… une fois le contrat signé
    providers: (process.env.CASINO_PROVIDERS || 'demo').split(',').map((s) => s.trim()).filter(Boolean),
    sessionTtlMin: Number(process.env.CASINO_SESSION_TTL_MIN || 240),
    demoSecret: process.env.CASINO_DEMO_SECRET || 'dev_casino_demo',
  },
  // URL publique de l'API (les jeux démo sont servis par le backend et affichés en iframe)
  publicApiUrl: (process.env.PUBLIC_API_URL || `http://localhost:${process.env.PORT || 4000}`).replace(/\/$/, ''),
};

module.exports = env;

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const env = require('./config/env');
const { authenticate } = require('./middleware/auth');
const { notFoundHandler, errorHandler } = require('./middleware/error');
const casino = require('./routes/casino');

const app = express();

app.set('trust proxy', 1);
if (env.nodeEnv !== 'test') app.use(morgan('dev'));

// Jeux du fournisseur démo : pages affichées en iframe sur le site joueur (autre origine)
app.use(
  '/demo-games',
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: { 'frame-ancestors': ["'self'", env.clientUrl], 'upgrade-insecure-requests': null },
    },
    frameguard: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }),
  express.static(path.join(__dirname, 'demo-games'), { maxAge: env.nodeEnv === 'production' ? '1h' : 0 })
);

app.use(helmet());
app.use(cors({ origin: env.clientUrl, credentials: true }));
// Callbacks des fournisseurs casino : avant express.json (signature sur le corps brut) et hors limite /api
app.use('/api/casino-cb', casino.callbackRouter);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false }));

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/public', require('./routes/matches'));
app.use('/api/public', require('./routes/sportsbook'));
app.use('/api/public/casino', casino.publicRouter);
app.use('/api/demo-provider', casino.demoRouter);
app.use('/api/casino', authenticate, casino.playerRouter);
app.use('/api/users', authenticate, require('./routes/users'));
app.use('/api/superadmin', authenticate, require('./routes/superadmin'));
app.use('/api', authenticate, require('./routes/common'));

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;

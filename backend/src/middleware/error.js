const { AppError } = require('../utils/errors');

function notFoundHandler(_req, res) {
  res.status(404).json({ error: { code: 'ROUTE_NOT_FOUND' } });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
  }
  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ error: { code: 'DUPLICATE', message: 'Déjà existant' } });
  }
  console.error(err);
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Erreur serveur' } });
}

module.exports = { notFoundHandler, errorHandler };

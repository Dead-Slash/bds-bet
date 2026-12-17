const { badRequest } = require('../utils/errors');

// validate({ body, query, params }) avec des schémas zod
const validate = (schemas) => (req, _res, next) => {
  for (const key of ['body', 'query', 'params']) {
    if (!schemas[key]) continue;
    const result = schemas[key].safeParse(req[key]);
    if (!result.success) {
      return next(badRequest('VALIDATION_ERROR', 'Données invalides', result.error.issues));
    }
    // req.query est en lecture seule dans Express 5 : on stocke la version validée à part
    if (key === 'query') req.validQuery = result.data;
    else req[key] = result.data;
  }
  next();
};

module.exports = validate;

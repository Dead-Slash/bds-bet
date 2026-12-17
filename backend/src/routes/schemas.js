const { z } = require('zod');

const id = z.coerce.number().int().positive();
const money = z.coerce.number().positive().max(100000000);
// z.null() en premier : sinon z.coerce transforme null en 0
const optMoney = z.union([z.null(), z.coerce.number().min(0).max(100000000)]).optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

module.exports = {
  z, id, money, optMoney, date, pagination,
  idParam: z.object({ id }),
  username: z.string().trim().min(3).max(50).regex(/^[a-zA-Z0-9_.-]+$/, 'Caractères autorisés : lettres, chiffres, _ . -'),
  password: z.string().min(6).max(100),
};

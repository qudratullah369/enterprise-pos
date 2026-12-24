import { Router } from 'express';
import { z } from 'zod';
import { Role } from '@prisma/client';
import { prisma, lockLedger } from '../../shared/db.js';
import { passwordSchema } from '../../shared/validation.js';
import { AppError } from '../../shared/errors/AppError.js';
import { authService } from '../auth/auth.service.js';

/** First run: creates the shop and its owner. Closed for good once any account exists. */
const router = Router();

const setupSchema = z.object({
  shopName: z.string().trim().min(1).max(120),
  address: z.string().max(300).optional(),
  phone: z.string().max(30).optional(),
  currencyCode: z.string().length(3).toUpperCase().default('PKR'),
  currencySymbol: z.string().min(1).max(5).default('Rs'),
  taxRate: z.number().min(0).max(100).default(0),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().max(80).default(''),
  email: z.email().max(200).transform((e) => e.toLowerCase()),
  password: passwordSchema,
});

router.get('/', async (_req, res, next) => {
  try {
    res.json({ success: true, data: { needsSetup: (await prisma.user.count()) === 0 } });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const body = setupSchema.parse(req.body);
    if ((await prisma.user.count()) > 0) throw new AppError('Setup is already done', 403);
    const passwordHash = await authService.hashPassword(body.password);
    await prisma.$transaction(async (tx) => {
      await lockLedger(tx);
      if ((await tx.user.count()) > 0) throw new AppError('Setup is already done', 403);
      const tax = body.taxRate > 0
        ? await tx.taxProfile.create({ data: { code: 'SALES', name: `Sales tax ${body.taxRate}%`, rate: body.taxRate } })
        : null;
      const branch = await tx.branch.create({
        data: {
          code: 'MAIN', name: body.shopName, address: body.address, phone: body.phone,
          currencyCode: body.currencyCode, currencySymbol: body.currencySymbol, taxProfileId: tax?.id,
        },
      });
      await tx.user.create({
        data: {
          email: body.email, passwordHash, firstName: body.firstName, lastName: body.lastName,
          role: Role.ADMIN, branchId: branch.id,
        },
      });
    });
    const session = await authService.login(body);
    const { recoveryCode } = await authService.newRecoveryCode(session.user.id, body.password);
    res.status(201).json({ success: true, data: { ...session, recoveryCode } });
  } catch (err) {
    next(err);
  }
});

export default router;

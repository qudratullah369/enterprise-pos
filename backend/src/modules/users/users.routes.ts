import { Router } from 'express';
import { z } from 'zod';
import { Role } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { audit } from '../../shared/audit.js';
import { idSchema, passwordSchema } from '../../shared/validation.js';
import { AppError } from '../../shared/errors/AppError.js';
import { authenticate, authorize } from '../../middleware/auth.middleware.js';
import { authService } from '../auth/auth.service.js';

/** Staff accounts. ADMIN only. Accounts are switched off, never deleted, so old sales keep their cashier. */
const router = Router();
router.use(authenticate, authorize(Role.ADMIN));

const userSchema = z.object({
  email: z.email().max(200).transform((e) => e.toLowerCase()),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().max(80),
  role: z.enum(Role),
  branchId: idSchema.nullable(),
});

const publicFields = {
  id: true, email: true, firstName: true, lastName: true, role: true, isActive: true, branchId: true, createdAt: true,
  branch: { select: { id: true, code: true, name: true } },
} as const;

async function checkBranch(role: Role, branchId: string | null) {
  if (!branchId) {
    if (role !== Role.ADMIN) throw new AppError('Choose a branch for this user', 400);
    return;
  }
  if (!(await prisma.branch.findUnique({ where: { id: branchId } }))) throw new AppError('Branch not found', 404);
}

router.get('/', async (_req, res, next) => {
  try {
    const items = await prisma.user.findMany({ select: publicFields, orderBy: [{ isActive: 'desc' }, { firstName: 'asc' }] });
    res.json({ success: true, data: { items } });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { password, ...body } = userSchema.extend({ password: passwordSchema }).parse(req.body);
    await checkBranch(body.role, body.branchId);
    if (await prisma.user.findUnique({ where: { email: body.email } })) throw new AppError('This email already has an account', 409);
    const passwordHash = await authService.hashPassword(password);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { ...body, passwordHash }, select: publicFields });
      await audit(tx, { userId: req.user!.userId, action: 'CREATE', entity: 'User', entityId: created.id, newValues: body });
      return created;
    });
    res.status(201).json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const id = req.params.id;
    const { password, ...body } = userSchema
      .partial()
      .extend({ isActive: z.boolean().optional(), password: passwordSchema.optional() })
      .parse(req.body);
    const old = await prisma.user.findUnique({ where: { id }, select: publicFields });
    if (!old) throw new AppError('User not found', 404);
    if (id === req.user!.userId && (body.isActive === false || (body.role && body.role !== Role.ADMIN))) {
      throw new AppError('You cannot switch off your own account or remove your own admin role', 400);
    }
    await checkBranch(body.role ?? old.role, body.branchId === undefined ? old.branchId : body.branchId);
    const secret = password
      ? { passwordHash: await authService.hashPassword(password), passwordChangedAt: new Date() }
      : {};
    const user = await prisma.$transaction(async (tx) => {
      await audit(tx, {
        userId: req.user!.userId, action: password ? 'UPDATE_PASSWORD' : 'UPDATE', entity: 'User', entityId: id,
        oldValues: old, newValues: body,
      });
      return tx.user.update({ where: { id }, data: { ...body, ...secret }, select: publicFields });
    });
    res.json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
});

export default router;

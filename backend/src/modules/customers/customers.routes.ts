import { Router } from 'express';
import { z } from 'zod';
import { idSchema, pageQuery } from '../../shared/validation.js';
import { customersService } from './customers.service.js';
import { authenticate, authorize } from '../../middleware/auth.middleware.js';
import { readableBranch, resolveAuthorizedBranch } from '../../shared/authorization/branch.js';
import { Role } from '@prisma/client';

const router = Router();
router.use(authenticate);

const createSchema = z.object({
  name: z.string().min(1).max(200),
  code: z.string().max(50).optional(),
  email: z.string().email().optional(),
  phone: z.string().max(30).optional(),
  address: z.string().optional(),
  branchId: idSchema.optional(),
});

router.get('/', async (req, res, next) => {
  try {
    const data = await customersService.list({
      search: req.query.search as string | undefined,
      branchId: readableBranch(req.user!, req.query.branchId),
      ...pageQuery(req.query, 50),
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = req.params.id as string;
    const data = await customersService.findById(id, req.user!);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/', authorize(Role.ADMIN, Role.MANAGER, Role.CASHIER), async (req, res, next) => {
  try {
    const body = createSchema.parse(req.body);
    const data = await customersService.create({ ...body, branchId: resolveAuthorizedBranch(req.user!, body.branchId) ?? undefined });
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', authorize(Role.ADMIN, Role.MANAGER), async (req, res, next) => {
  try {
    const body = createSchema
      .omit({ branchId: true })
      .partial()
      .extend({ isActive: z.boolean().optional() })
      .parse(req.body);

    const id = req.params.id as string;
    const data = await customersService.update(id, body, req.user!);

    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default router;

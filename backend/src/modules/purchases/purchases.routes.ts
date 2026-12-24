import { Router } from 'express';
import { z } from 'zod';
import { idSchema, pageQuery } from '../../shared/validation.js';
import { purchasesService } from './purchases.service.js';
import { authenticate, authorize } from '../../middleware/auth.middleware.js';
import { Role, PurchaseStatus } from '@prisma/client';
import { assertBranchAccess, readableBranch } from '../../shared/authorization/branch.js';

const router = Router();
router.use(authenticate);

const createSchema = z.object({
  supplierId: idSchema,
  branchId: idSchema,
  items: z
    .array(
      z.object({
        productId: idSchema,
        quantity: z.number().positive(),
        unitCost: z.number().min(0),
        taxRate: z.number().min(0).max(100).optional(),
      })
    )
    .min(1),
  expectedDate: z.string().datetime().optional(),
  notes: z.string().optional(),
});

const receiveSchema = z.object({
  items: z
    .array(
      z.object({
        purchaseItemId: idSchema,
        quantity: z.number().positive(),
        lotNumber: z.string().optional(),
        expiryDate: z.string().datetime().optional(),
      })
    )
    .min(1),
});

router.get('/', authorize(Role.ADMIN, Role.MANAGER, Role.INVENTORY), async (req, res, next) => {
  try {
    const data = await purchasesService.list({
      branchId:
        readableBranch(req.user!, req.query.branchId),
      status: z.enum(PurchaseStatus).optional().parse(req.query.status || undefined),
      ...pageQuery(req.query, 30),
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', authorize(Role.ADMIN, Role.MANAGER, Role.INVENTORY), async (req, res, next) => {
  try {
    const po = await purchasesService.findById({
      id: req.params.id as string,
      user: {
        userId: req.user!.userId,
        role: req.user!.role,
        branchId: req.user!.branchId,
      },
    });

    res.json({ success: true, data: po });
  } catch (err) {
    next(err);
  }
});

router.post('/', authorize(Role.ADMIN, Role.MANAGER, Role.INVENTORY), async (req, res, next) => {
  try {
    const body = createSchema.parse(req.body);
    assertBranchAccess(req.user!, body.branchId);
    const po = await purchasesService.create({
      ...body,
      expectedDate: body.expectedDate ? new Date(body.expectedDate) : undefined,
    });
    res.status(201).json({ success: true, data: po });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:id/receive',
  authorize(Role.ADMIN, Role.MANAGER, Role.INVENTORY),
  async (req, res, next) => {
    try {
      const body = receiveSchema.parse(req.body);

      const po = await purchasesService.receive({
        poId: req.params.id as string,
        user: {
          userId: req.user!.userId,
          role: req.user!.role,
          branchId: req.user!.branchId,
        },
        items: body.items.map((i) => ({
          ...i,
          expiryDate: i.expiryDate ? new Date(i.expiryDate) : undefined,
        })),
      });
      res.json({ success: true, data: po });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/:id/cancel', authorize(Role.ADMIN, Role.MANAGER), async (req, res, next) => {
  try {
    res.json({ success: true, data: await purchasesService.cancel({ id: req.params.id as string, user: req.user! }) });
  } catch (err) {
    next(err);
  }
});

export default router;

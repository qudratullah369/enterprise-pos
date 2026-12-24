import { Router } from 'express';
import { z } from 'zod';
import { idSchema, pageQuery } from '../../shared/validation.js';
import { salesService } from './sales.service.js';
import { authenticate, authorize } from '../../middleware/auth.middleware.js';
import { Role, PaymentMethod } from '@prisma/client';
import { assertBranchAccess, readableBranch } from '../../shared/authorization/branch.js';

const router = Router();

router.use(authenticate);

const createSaleSchema = z.object({
  branchId: idSchema,
  customerId: idSchema.optional(),
  items: z
    .array(
      z.object({
        productId: idSchema,
        quantity: z.number().positive(),
        unitPrice: z.number().min(0).optional(),
        discount: z.number().min(0).optional(),
      })
    )
    .min(1),
  paymentMethod: z.nativeEnum(PaymentMethod),
  paidAmount: z.number().min(0),
  discountAmount: z.number().min(0).optional(),
  notes: z.string().max(500).optional(),
  clientRef: z.string().min(8).max(64).optional(),
  soldAt: z.iso.datetime().optional(),
});

const sellers = [Role.ADMIN, Role.MANAGER, Role.CASHIER];

router.get('/', authorize(...sellers, Role.ACCOUNTANT), async (req, res, next) => {
  try {
    const data = await salesService.list({
      branchId: readableBranch(req.user!, req.query.branchId),
      search: req.query.search as string | undefined,
      date: (req.query.date as string) || undefined,
      ...pageQuery(req.query, 30),
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', authorize(...sellers, Role.ACCOUNTANT), async (req, res, next) => {
  try {
    res.json({ success: true, data: await salesService.findById(req.params.id as string, req.user!) });
  } catch (err) {
    next(err);
  }
});

router.post('/', authorize(Role.ADMIN, Role.MANAGER, Role.CASHIER), async (req, res, next) => {
  try {
    const body = createSaleSchema.parse(req.body);
    assertBranchAccess(req.user!, body.branchId);
    const sale = await salesService.createSale({
      ...body,
      soldAt: body.soldAt ? new Date(body.soldAt) : undefined,
      cashierId: req.user!.userId,
      canOverridePrice: req.user!.role === Role.ADMIN || req.user!.role === Role.MANAGER,
    });
    res.status(201).json({ success: true, data: sale });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/void', authorize(Role.ADMIN, Role.MANAGER), async (req, res, next) => {
  try {
    const reason = z.object({ reason: z.string().min(3).max(500) }).parse(req.body).reason;
    const sale = await salesService.voidSale({
      saleId: req.params.id as string,
      user: {
        userId: req.user!.userId,
        role: req.user!.role,
        branchId: req.user!.branchId,
      },
      reason,
    });
    res.json({ success: true, data: sale });
  } catch (err) {
    next(err);
  }
});

const refundSchema = z.object({
  items: z
    .array(
      z.object({
        saleItemId: idSchema,
        quantity: z.number().positive(),
      })
    )
    .min(1),
  reason: z.string().min(3).max(500),
});

router.post(
  '/:id/refund',
  authorize(Role.ADMIN, Role.MANAGER, Role.CASHIER),
  async (req, res, next) => {
    try {
      const body = refundSchema.parse(req.body);
      const id = req.params.id as string;
      const sale = await salesService.refundSale({
        saleId: id,
        user: {
          userId: req.user!.userId,
          role: req.user!.role,
          branchId: req.user!.branchId,
        },
        items: body.items,
        reason: body.reason,
      });
      res.json({ success: true, data: sale });
    } catch (err) {
      next(err);
    }
  }
);

export default router;

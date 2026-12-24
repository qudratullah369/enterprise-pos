import { Router } from 'express';
import { z } from 'zod';
import { Role } from '@prisma/client';
import { prisma, lockLedger } from '../../shared/db.js';
import { audit } from '../../shared/audit.js';
import { idSchema, pageQuery } from '../../shared/validation.js';
import { AppError } from '../../shared/errors/AppError.js';
import { assertBranchAccess, readableBranch } from '../../shared/authorization/branch.js';
import { authenticate, authorize } from '../../middleware/auth.middleware.js';
import { fifoService } from './fifo.service.js';

const router = Router();
router.use(authenticate, authorize(Role.ADMIN, Role.MANAGER, Role.INVENTORY));

const adjustSchema = z.object({
  productId: idSchema,
  branchId: idSchema,
  /** Plus adds stock (opening stock, found items), minus removes it */
  quantity: z.number().refine((n) => n !== 0, 'Quantity cannot be zero'),
  type: z.enum(['ADJUSTMENT', 'DAMAGE', 'EXPIRED']).default('ADJUSTMENT'),
  /** Cost of added stock; the product's last cost when left out */
  unitCost: z.number().min(0).optional(),
  reason: z.string().trim().min(3).max(300),
});

router.post('/adjust', async (req, res, next) => {
  try {
    const body = adjustSchema.parse(req.body);
    assertBranchAccess(req.user!, body.branchId);
    if (body.quantity > 0 && body.type !== 'ADJUSTMENT') throw new AppError('Damaged or expired stock must be a minus quantity', 400);

    await prisma.$transaction(async (tx) => {
      await lockLedger(tx);
      const product = await tx.product.findFirst({
        where: { id: body.productId, OR: [{ branchId: body.branchId }, { branchId: null }] },
      });
      if (!product) throw new AppError('Product not found', 404);
      if (!product.trackInventory) throw new AppError('Stock is not tracked for this product', 400);

      let unitCost;
      if (body.quantity > 0) {
        unitCost = body.unitCost ?? product.costPrice;
        await fifoService.createLot({ productId: product.id, branchId: body.branchId, quantity: body.quantity, unitCost, tx });
      } else {
        const { totalCost } = await fifoService.consume(product.id, body.branchId, -body.quantity, null, tx, product.name);
        unitCost = totalCost.div(-body.quantity);
      }
      await tx.stockMovement.create({
        data: {
          productId: product.id, branchId: body.branchId, type: body.type, quantity: body.quantity, unitCost,
          referenceType: 'ADJUSTMENT', notes: body.reason, createdById: req.user!.userId,
        },
      });
      await audit(tx, { userId: req.user!.userId, action: 'STOCK_ADJUST', entity: 'Product', entityId: product.id, newValues: body });
    });
    res.status(201).json({ success: true, data: await fifoService.getStockValuation(body.productId, body.branchId) });
  } catch (err) {
    next(err);
  }
});

/** Stock history, newest first */
router.get('/movements', async (req, res, next) => {
  try {
    const { page, limit } = pageQuery(req.query, 50);
    const take = Math.min(limit, 200);
    const items = await prisma.stockMovement.findMany({
      where: {
        branchId: readableBranch(req.user!, req.query.branchId),
        productId: (req.query.productId as string) || undefined,
      },
      include: { product: { select: { name: true, sku: true, unit: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * take,
      take,
    });
    res.json({ success: true, data: { items } });
  } catch (err) {
    next(err);
  }
});

export default router;

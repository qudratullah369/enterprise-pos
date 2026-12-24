import { Router } from 'express';
import { z } from 'zod';
import { idSchema, pageQuery } from '../../shared/validation.js';
import { productsService } from './products.service.js';
import { readableBranch } from '../../shared/authorization/branch.js';
import { authenticate, authorize } from '../../middleware/auth.middleware.js';
import { AppError } from '../../shared/errors/AppError.js';
import { Role } from '@prisma/client';

const router = Router();
router.use(authenticate);

const createSchema = z.object({
  sku: z.string().min(1).max(50),
  barcode: z.string().min(1).max(50).optional(),
  name: z.string().min(1).max(200),
  description: z.string().optional(),
  categoryId: idSchema.optional(),
  unit: z.string().min(1).max(20).optional(),
  costPrice: z.number().min(0),
  sellingPrice: z.number().min(0),
  taxRate: z.number().min(0).max(100).optional(),
  reorderLevel: z.number().int().min(0).optional(),
  trackInventory: z.boolean().optional(),
  /** null = sold at every branch (ADMIN only) */
  branchId: idSchema.nullable().optional(),
  taxProfileId: idSchema.nullable().optional(),
});

const updateSchema = createSchema.partial().extend({
  isActive: z.boolean().optional(),
  barcode: z.string().min(1).max(50).nullable().optional(),
  categoryId: idSchema.nullable().optional(),
  description: z.string().nullable().optional(),
});

router.get('/', async (req, res, next) => {
  try {
    const data = await productsService.list({
      search: req.query.search as string | undefined,
      categoryId: req.query.categoryId as string | undefined,
      branchId: readableBranch(req.user!, req.query.branchId),
      isActive: req.query.isActive === 'all' ? undefined : req.query.isActive !== 'false',
      ...pageQuery(req.query, 50),
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/barcode/:code', async (req, res, next) => {
  try {
    const product = await productsService.lookup({ barcode: req.params.code }, readableBranch(req.user!, req.query.branchId));
    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
});

router.get('/sku/:sku', async (req, res, next) => {
  try {
    const product = await productsService.lookup({ sku: req.params.sku }, readableBranch(req.user!, req.query.branchId));
    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
});

router.get('/low-stock', authorize(Role.ADMIN, Role.MANAGER, Role.INVENTORY), async (req, res, next) => {
  try {
    const branchId = readableBranch(req.user!, req.query.branchId);
    const items = await productsService.lowStock(branchId);
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const product = await productsService.findById(req.params.id, req.user!);
    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/stock', async (req, res, next) => {
  try {
    const branchId = readableBranch(req.user!, req.query.branchId);
    if (!branchId) throw new AppError('branchId required', 400);
    await productsService.findById(req.params.id, req.user!);
    const stock = await productsService.getStock(req.params.id, branchId);
    res.json({ success: true, data: stock });
  } catch (err) {
    next(err);
  }
});

router.post('/', authorize(Role.ADMIN, Role.MANAGER, Role.INVENTORY), async (req, res, next) => {
  try {
    const body = createSchema.parse(req.body);
    const product = await productsService.create(
      { ...body, branchId: body.branchId === undefined ? req.user!.branchId : body.branchId },
      req.user!,
    );
    res.status(201).json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', authorize(Role.ADMIN, Role.MANAGER, Role.INVENTORY), async (req, res, next) => {
  try {
    const body = updateSchema.parse(req.body);
    const id = req.params.id as string;
    const product = await productsService.update(id, body, req.user!);
    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
});

export default router;

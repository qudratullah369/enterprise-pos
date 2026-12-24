/**
 * Products Service
 * CRUD + barcode / SKU lookup + stock summary
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { AppError } from '../../shared/errors/AppError.js';
import { resolveTax } from '../../shared/pricing.js';
import { assertProductReadable, assertProductWritable, BranchScopedUser } from '../../shared/authorization/branch.js';
import { fifoService } from '../inventory/fifo.service.js';


export interface CreateProductInput {
  sku: string;
  barcode?: string;
  name: string;
  description?: string;
  categoryId?: string;
  unit?: string;
  costPrice: number;
  sellingPrice: number;
  taxRate?: number;
  reorderLevel?: number;
  trackInventory?: boolean;
  branchId?: string | null;
  taxProfileId?: string | null;
}

export interface UpdateProductInput {
  sku?: string;
  barcode?: string | null;
  name?: string;
  description?: string | null;
  categoryId?: string | null;
  unit?: string;
  costPrice?: number;
  sellingPrice?: number;
  taxRate?: number;
  reorderLevel?: number;
  isActive?: boolean;
  trackInventory?: boolean;
  taxProfileId?: string | null;
  branchId?: string | null;
}

export class ProductsService {
  async create(data: CreateProductInput, user: BranchScopedUser) {
    assertProductWritable({ branchId: data.branchId }, user);
    const existing = await prisma.product.findFirst({
      where: {
        OR: [
          { sku: data.sku },
          ...(data.barcode ? [{ barcode: data.barcode }] : []),
        ],
      },
    });
    if (existing) {
      throw new AppError('SKU or barcode already exists', 409);
    }

    return prisma.product.create({
      data: {
        sku: data.sku,
        barcode: data.barcode,
        name: data.name,
        description: data.description,
        categoryId: data.categoryId,
        unit: data.unit ?? 'pcs',
        costPrice: data.costPrice,
        sellingPrice: data.sellingPrice,
        taxRate: data.taxRate ?? 0,
        reorderLevel: data.reorderLevel ?? 10,
        trackInventory: data.trackInventory ?? true,
        branchId: data.branchId,
        taxProfileId: data.taxProfileId,
      },
      include: { category: true },
    });
  }

  async update(id: string, data: UpdateProductInput, user: BranchScopedUser) {
    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) throw new AppError('Product not found', 404);
    assertProductWritable(product, user);
    if (data.branchId !== undefined) assertProductWritable({ branchId: data.branchId }, user);

    if (data.sku || data.barcode) {
      const conflict = await prisma.product.findFirst({
        where: {
          id: { not: id },
          OR: [
            ...(data.sku ? [{ sku: data.sku }] : []),
            ...(data.barcode ? [{ barcode: data.barcode }] : []),
          ],
        },
      });
      if (conflict) throw new AppError('SKU or barcode already exists', 409);
    }

    return prisma.product.update({
      where: { id },
      data: {
        ...data,
        costPrice: data.costPrice !== undefined ? new Prisma.Decimal(data.costPrice) : undefined,
        sellingPrice: data.sellingPrice !== undefined ? new Prisma.Decimal(data.sellingPrice) : undefined,
        taxRate: data.taxRate !== undefined ? new Prisma.Decimal(data.taxRate) : undefined,
      },
      include: { category: true },
    });
  }

  async findById(id: string, user: BranchScopedUser) {
    const product = await prisma.product.findUnique({ where: { id }, include: { category: true } });
    if (!product) throw new AppError('Product not found', 404);
    assertProductReadable(product, user);
    return product;
  }

  /** One sellable product by barcode or SKU, as the till needs it. */
  async lookup(key: { barcode: string } | { sku: string }, branchId?: string) {
    const product = await prisma.product.findFirst({
      where: { ...key, isActive: true, ...(branchId ? { OR: [{ branchId }, { branchId: null }] } : {}) },
      include: { category: true, taxProfile: true },
    });
    if (!product) throw new AppError('Product not found', 404);
    return (await this.withStockAndTax([product], branchId))[0];
  }

  /** Adds stock on hand and the tax that really applies at the branch. */
  private async withStockAndTax<T extends Prisma.ProductGetPayload<{ include: { taxProfile: true } }>>(products: T[], branchId?: string) {
    const [stock, branch] = await Promise.all([
      prisma.inventoryLot.groupBy({
        by: ['productId'],
        where: { productId: { in: products.map((p) => p.id) }, ...(branchId ? { branchId } : {}) },
        _sum: { quantity: true },
      }),
      branchId ? prisma.branch.findUnique({ where: { id: branchId }, include: { taxProfile: true } }) : null,
    ]);
    const onHand = new Map(stock.map((s) => [s.productId, s._sum.quantity]));
    return products.map((p) => {
      const tax = resolveTax(p, branch);
      return {
        ...p,
        quantityOnHand: onHand.get(p.id) ?? new Prisma.Decimal(0),
        effectiveTaxRate: tax.rate,
        taxInclusive: tax.inclusive,
      };
    });
  }

  async list(params: {
    search?: string;
    categoryId?: string;
    branchId?: string;
    isActive?: boolean;
    page?: number;
    limit?: number;
  }) {
    const page = params.page ?? 1;
    const limit = Math.min(params.limit ?? 50, 500);
    const skip = (page - 1) * limit;

    const where: Prisma.ProductWhereInput = {};
    if (params.isActive !== undefined) where.isActive = params.isActive;
    if (params.categoryId) where.categoryId = params.categoryId;
    const and: Prisma.ProductWhereInput[] = [];
    if (params.branchId) and.push({ OR: [{ branchId: params.branchId }, { branchId: null }] });
    if (params.search) {
      and.push({ OR: [
        { name: { contains: params.search, mode: 'insensitive' } },
        { sku: { contains: params.search, mode: 'insensitive' } },
        { barcode: { contains: params.search, mode: 'insensitive' } },
      ] });
    }
    where.AND = and;

    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: { category: true, taxProfile: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      prisma.product.count({ where }),
    ]);

    return {
      items: await this.withStockAndTax(items, params.branchId),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    };
  }

  async getStock(productId: string, branchId: string) {
    return fifoService.getStockValuation(productId, branchId);
  }

  async lowStock(branchId?: string) {
    // Products where sum of lot quantities <= reorderLevel
    const products = await prisma.product.findMany({
      where: {
        isActive: true,
        trackInventory: true,
        ...(branchId ? { OR: [{ branchId }, { branchId: null }] } : {}),
      },
      include: {
        inventoryLots: {
          where: {
            quantity: { gt: 0 },
            ...(branchId ? { branchId } : {}),
          },
        },
      },
    });

    return products
      .map((p) => {
        const onHand = p.inventoryLots.reduce(
          (sum, lot) => sum.add(lot.quantity),
          new Prisma.Decimal(0)
        );
        return {
          id: p.id,
          sku: p.sku,
          name: p.name,
          reorderLevel: p.reorderLevel,
          quantityOnHand: onHand,
          isLow: onHand.lte(p.reorderLevel),
        };
      })
      .filter((p) => p.isLow);
  }
}

export const productsService = new ProductsService();

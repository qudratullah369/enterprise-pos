/**
 * Sales Service
 * Complete sale lifecycle (sale, void, refund) with FIFO cost of goods.
 */

import { Prisma, PaymentMethod, SaleStatus } from '@prisma/client';
import { prisma, lockLedger } from '../../shared/db.js';
import { audit } from '../../shared/audit.js';
import { localDate, dayRange } from '../../shared/dates.js';
import { priceLine, resolveTax, round2 } from '../../shared/pricing.js';
import { fifoService } from '../inventory/fifo.service.js';
import { AppError } from '../../shared/errors/AppError.js';
import { assertBranchAccess } from '../../shared/authorization/branch.js';

export interface SaleItemInput {
  productId: string;
  quantity: number;
  unitPrice?: number;
  discount?: number;
}

export interface CreateSaleInput {
  branchId: string;
  cashierId: string;
  /** Admins and managers may change prices and give discounts */
  canOverridePrice: boolean;
  customerId?: string;
  items: SaleItemInput[];
  paymentMethod: PaymentMethod;
  paidAmount: number;
  discountAmount?: number;
  notes?: string;
  clientRef?: string;
  /** When an offline sale really happened */
  soldAt?: Date;
}

type Actor = { userId: string; role: string; branchId?: string | null };
const ZERO = new Prisma.Decimal(0);
const MAX_OFFLINE_DAYS = 30;

const fullSale = {
  items: {
    include: {
      product: { select: { id: true, sku: true, name: true, unit: true } },
      fifoConsumptions: true,
    },
  },
  payments: true,
  cashier: { select: { id: true, firstName: true, lastName: true } },
  customer: true,
  branch: true,
} satisfies Prisma.SaleInclude;

export class SalesService {
  async createSale(input: CreateSaleInput) {
    if (!input.items?.length) throw new AppError('Sale must contain at least one item', 400);

    return prisma.$transaction(async (tx) => {
      await lockLedger(tx);

      // A till that lost the reply sends the same sale again: give back the first one
      if (input.clientRef) {
        const existing = await tx.sale.findUnique({ where: { clientRef: input.clientRef }, include: fullSale });
        if (existing) {
          if (existing.branchId !== input.branchId) throw new AppError('This sale reference is already used', 409);
          return existing;
        }
      }

      const branch = await tx.branch.findUnique({ where: { id: input.branchId }, include: { taxProfile: true } });
      if (!branch?.isActive) throw new AppError('Branch not found or inactive', 404);

      const productIds = [...new Set(input.items.map((i) => i.productId))];
      const products = await tx.product.findMany({
        where: { id: { in: productIds }, isActive: true, OR: [{ branchId: branch.id }, { branchId: null }] },
        include: { taxProfile: true },
      });
      if (products.length !== productIds.length) {
        throw new AppError('One or more products not found or inactive', 404);
      }
      const productMap = new Map(products.map((p) => [p.id, p]));

      if (input.customerId) {
        const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
        if (!customer?.isActive || (customer.branchId && customer.branchId !== branch.id)) {
          throw new AppError('Customer not found', 404);
        }
      }

      let subtotal = ZERO;
      let taxAmount = ZERO;
      const lines = input.items.map((item) => {
        const product = productMap.get(item.productId)!;
        const quantity = new Prisma.Decimal(item.quantity).toDecimalPlaces(4);
        if (quantity.lte(0)) throw new AppError('Quantity is too small', 400);
        const unitPrice = round2(new Prisma.Decimal(item.unitPrice ?? product.sellingPrice));
        const discount = round2(new Prisma.Decimal(item.discount ?? 0));
        if (!input.canOverridePrice) {
          if (!unitPrice.eq(product.sellingPrice)) {
            throw new AppError(`The price of ${product.name} is now ${product.sellingPrice.toFixed(2)}`, 409, { code: 'PRICE_CHANGED' });
          }
          if (discount.gt(0)) throw new AppError('Only a manager can give a discount', 403);
        }
        const tax = resolveTax(product, branch);
        const money = priceLine({ quantity, unitPrice, discount, rate: tax.rate, inclusive: tax.inclusive });
        subtotal = subtotal.add(money.net);
        taxAmount = taxAmount.add(money.tax);
        return { product, quantity, unitPrice, discount, taxRate: tax.rate, ...money };
      });

      const discountAmount = round2(new Prisma.Decimal(input.discountAmount ?? 0));
      if (discountAmount.gt(0) && !input.canOverridePrice) throw new AppError('Only a manager can give a discount', 403);
      const totalAmount = subtotal.add(taxAmount).sub(discountAmount);
      if (totalAmount.lt(0)) throw new AppError('Discount is more than the sale total', 400);

      const tendered = round2(new Prisma.Decimal(input.paidAmount));
      if (tendered.lt(totalAmount)) throw new AppError('Paid amount is less than total', 400);
      // Only cash gives change
      const paidAmount = input.paymentMethod === PaymentMethod.CASH ? tendered : totalAmount;

      const register = await tx.cashRegister.findFirst({ where: { userId: input.cashierId, closedAt: null } });
      if (register && register.branchId !== branch.id) {
        throw new AppError('Your cash register is open at another branch. Close it first.', 409);
      }

      let createdAt: Date | undefined;
      if (input.soldAt) {
        const age = Date.now() - input.soldAt.getTime();
        if (age > MAX_OFFLINE_DAYS * 86_400_000) throw new AppError('This offline sale is too old', 400);
        createdAt = age > 0 ? input.soldAt : undefined;
      }

      const sale = await tx.sale.create({
        data: {
          invoiceNumber: await this.nextInvoiceNumber(tx),
          clientRef: input.clientRef,
          branchId: branch.id,
          cashierId: input.cashierId,
          customerId: input.customerId,
          subtotal,
          discountAmount,
          taxAmount,
          totalAmount,
          paidAmount,
          changeAmount: paidAmount.sub(totalAmount),
          paymentMethod: input.paymentMethod,
          notes: input.notes,
          createdAt,
        },
      });

      for (const line of lines) {
        const saleItem = await tx.saleItem.create({
          data: {
            saleId: sale.id,
            productId: line.product.id,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            discount: line.discount,
            taxRate: line.taxRate,
            taxAmount: line.tax,
            lineTotal: line.total,
          },
        });

        let cost = line.quantity.mul(line.product.costPrice);
        if (line.product.trackInventory) {
          cost = (await fifoService.consume(line.product.id, branch.id, line.quantity, saleItem.id, tx, line.product.name)).totalCost;
          await tx.stockMovement.create({
            data: {
              productId: line.product.id,
              branchId: branch.id,
              type: 'SALE',
              quantity: line.quantity.neg(),
              unitCost: cost.div(line.quantity),
              referenceId: sale.id,
              referenceType: 'SALE',
              createdById: input.cashierId,
            },
          });
        }
        await tx.saleItem.update({ where: { id: saleItem.id }, data: { costOfGoods: cost } });
      }

      await tx.salePayment.create({
        data: { saleId: sale.id, method: input.paymentMethod, amount: totalAmount, cashRegisterId: register?.id },
      });

      return tx.sale.findUniqueOrThrow({ where: { id: sale.id }, include: fullSale });
    });
  }

  async list(params: { branchId?: string; search?: string; date?: string; page: number; limit: number }) {
    const limit = Math.min(params.limit, 100);
    const where: Prisma.SaleWhereInput = {};
    if (params.branchId) where.branchId = params.branchId;
    if (params.date) {
      const { start, end } = dayRange(params.date);
      where.createdAt = { gte: start, lt: end };
    }
    if (params.search) {
      where.OR = [
        { invoiceNumber: { contains: params.search, mode: 'insensitive' } },
        { customer: { name: { contains: params.search, mode: 'insensitive' } } },
        { customer: { phone: { contains: params.search } } },
      ];
    }
    const [items, total] = await Promise.all([
      prisma.sale.findMany({
        where,
        include: {
          cashier: { select: { firstName: true, lastName: true } },
          customer: { select: { name: true } },
          branch: { select: { code: true, currencySymbol: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * limit,
        take: limit,
      }),
      prisma.sale.count({ where }),
    ]);
    return { items, pagination: { page: params.page, limit, total, pages: Math.ceil(total / limit) } };
  }

  async findById(id: string, user: Actor) {
    const sale = await prisma.sale.findUnique({ where: { id }, include: fullSale });
    if (!sale) throw new AppError('Sale not found', 404);
    assertBranchAccess(user, sale.branchId);
    return sale;
  }

  /** Void a sale: all remaining stock goes back, all remaining money is returned. */
  async voidSale(params: { saleId: string; user: Actor; reason: string }) {
    return prisma.$transaction(async (tx) => {
      await lockLedger(tx);
      const sale = await tx.sale.findUnique({
        where: { id: params.saleId },
        include: { items: { include: { fifoConsumptions: true } }, payments: true },
      });
      if (!sale) throw new AppError('Sale not found', 404);
      assertBranchAccess(params.user, sale.branchId);
      if (sale.status === SaleStatus.VOIDED) throw new AppError('Sale is already voided', 400);
      if (sale.status === SaleStatus.REFUNDED) throw new AppError('Sale is already fully refunded', 400);

      for (const item of sale.items) {
        if (!item.fifoConsumptions.length) continue; // refunded already, or stock is not tracked
        await fifoService.restoreFromConsumptions(item.id, tx);
        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            branchId: sale.branchId,
            type: 'RETURN_SALE',
            quantity: item.quantity,
            unitCost: item.costOfGoods.div(item.quantity),
            referenceId: sale.id,
            referenceType: 'SALE_VOID',
            createdById: params.user.userId,
            notes: params.reason,
          },
        });
      }

      if (sale.totalAmount.gt(0)) {
        await tx.salePayment.create({
          data: {
            saleId: sale.id,
            method: sale.paymentMethod,
            amount: sale.totalAmount.neg(),
            reference: `VOID: ${params.reason.slice(0, 80)}`,
            cashRegisterId: await this.drawerForReturn(tx, sale, params.user.userId),
          },
        });
      }
      await audit(tx, {
        userId: params.user.userId, action: 'VOID', entity: 'Sale', entityId: sale.id,
        oldValues: { status: sale.status, totalAmount: sale.totalAmount }, newValues: { reason: params.reason },
      });

      return tx.sale.update({
        where: { id: sale.id },
        data: {
          status: SaleStatus.VOIDED,
          voidedAt: new Date(),
          voidedById: params.user.userId,
          voidReason: params.reason,
        },
        include: { items: true },
      });
    });
  }

  /**
   * Partial or full refund. Stock goes back to the lots it came from, and the
   * customer gets back what was really paid, so an order discount is shared out.
   */
  async refundSale(params: {
    saleId: string;
    user: Actor;
    items: Array<{ saleItemId: string; quantity: number }>;
    reason: string;
  }) {
    const { saleId, user, reason } = params;
    if (!params.items.length) throw new AppError('At least one item must be refunded', 400);

    const wanted = new Map<string, Prisma.Decimal>();
    for (const i of params.items) {
      wanted.set(i.saleItemId, (wanted.get(i.saleItemId) ?? ZERO).add(new Prisma.Decimal(i.quantity).toDecimalPlaces(4)));
    }

    return prisma.$transaction(async (tx) => {
      await lockLedger(tx);
      const sale = await tx.sale.findUnique({
        where: { id: saleId },
        include: {
          items: { include: { fifoConsumptions: { orderBy: { inventoryLot: { receivedAt: 'desc' } } } } },
          payments: true,
        },
      });
      if (!sale) throw new AppError('Sale not found', 404);
      assertBranchAccess(user, sale.branchId);
      if (sale.status === SaleStatus.VOIDED) throw new AppError('Cannot refund a voided sale', 400);
      if (sale.status === SaleStatus.REFUNDED) throw new AppError('Sale is already fully refunded', 400);

      const itemMap = new Map(sale.items.map((i) => [i.id, i]));
      let refundNet = ZERO;
      let refundTax = ZERO;

      for (const [saleItemId, qty] of wanted) {
        const item = itemMap.get(saleItemId);
        if (!item) throw new AppError(`Sale item ${saleItemId} not found on this sale`, 404);
        if (qty.lte(0)) throw new AppError('Refund quantity must be positive', 400);
        if (qty.gt(item.quantity)) throw new AppError('Cannot refund more than the sold quantity', 400);

        const share = qty.div(item.quantity);
        const whole = qty.eq(item.quantity);
        const net = whole ? item.lineTotal.sub(item.taxAmount) : round2(item.lineTotal.sub(item.taxAmount).mul(share));
        const tax = whole ? item.taxAmount : round2(item.taxAmount.mul(share));
        refundNet = refundNet.add(net);
        refundTax = refundTax.add(tax);

        // Newest lot first: the reverse of how the sale took the stock
        let cost = item.fifoConsumptions.length ? ZERO : item.costOfGoods.mul(share);
        let left = qty;
        for (const c of item.fifoConsumptions) {
          if (left.lte(0)) break;
          const back = Prisma.Decimal.min(c.quantity, left);
          await tx.inventoryLot.update({ where: { id: c.inventoryLotId }, data: { quantity: { increment: back } } });
          if (back.eq(c.quantity)) {
            await tx.fifoConsumption.delete({ where: { id: c.id } });
          } else {
            const keep = c.quantity.sub(back);
            await tx.fifoConsumption.update({ where: { id: c.id }, data: { quantity: keep, totalCost: keep.mul(c.unitCost) } });
          }
          cost = cost.add(back.mul(c.unitCost));
          left = left.sub(back);
        }

        await tx.saleItem.update({
          where: { id: item.id },
          data: {
            quantity: item.quantity.sub(qty),
            lineTotal: item.lineTotal.sub(net).sub(tax),
            taxAmount: item.taxAmount.sub(tax),
            discount: whole ? 0 : round2(item.discount.mul(new Prisma.Decimal(1).sub(share))),
            costOfGoods: whole ? 0 : item.costOfGoods.sub(cost),
          },
        });

        if (item.fifoConsumptions.length) {
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              branchId: sale.branchId,
              type: 'RETURN_SALE',
              quantity: qty,
              unitCost: cost.div(qty),
              referenceId: sale.id,
              referenceType: 'SALE_REFUND',
              createdById: user.userId,
              notes: reason,
            },
          });
        }
      }

      const remaining = await tx.saleItem.findMany({ where: { saleId } });
      const allReturned = remaining.every((i) => i.quantity.eq(0));
      const before = sale.subtotal.add(sale.taxAmount);
      const refundGross = refundNet.add(refundTax);
      const discountBack = allReturned || before.eq(0)
        ? sale.discountAmount
        : round2(sale.discountAmount.mul(refundGross).div(before));
      const refundTotal = refundGross.sub(discountBack);

      await tx.salePayment.create({
        data: {
          saleId,
          method: sale.paymentMethod,
          amount: refundTotal.neg(),
          reference: `REFUND: ${reason.slice(0, 80)}`,
          cashRegisterId: await this.drawerForReturn(tx, sale, user.userId),
        },
      });
      await audit(tx, {
        userId: user.userId, action: 'REFUND', entity: 'Sale', entityId: saleId,
        oldValues: { totalAmount: sale.totalAmount }, newValues: { refundTotal, reason, items: params.items },
      });

      return tx.sale.update({
        where: { id: saleId },
        data: {
          status: allReturned ? SaleStatus.REFUNDED : SaleStatus.PARTIAL_REFUND,
          subtotal: sale.subtotal.sub(refundNet),
          taxAmount: sale.taxAmount.sub(refundTax),
          discountAmount: sale.discountAmount.sub(discountBack),
          totalAmount: sale.totalAmount.sub(refundTotal),
          notes: [sale.notes, `[REFUND] ${reason}`].filter(Boolean).join('\n'),
        },
        include: fullSale,
      });
    });
  }

  /** Money goes out of the drawer of whoever does the return, else the drawer that took it. */
  private async drawerForReturn(
    tx: Prisma.TransactionClient,
    sale: { branchId: string; payments: Array<{ cashRegisterId: string | null }> },
    userId: string,
  ): Promise<string | undefined> {
    const own = await tx.cashRegister.findFirst({ where: { userId, branchId: sale.branchId, closedAt: null } });
    if (own) return own.id;
    const ids = sale.payments.flatMap((p) => p.cashRegisterId ?? []);
    return (await tx.cashRegister.findFirst({ where: { id: { in: ids }, closedAt: null } }))?.id;
  }

  /** Numbers run across all branches, because invoiceNumber is unique. Needs the ledger lock. */
  private async nextInvoiceNumber(tx: Prisma.TransactionClient): Promise<string> {
    const prefix = `INV-${localDate().replace(/-/g, '')}-`;
    const last = await tx.sale.findFirst({
      where: { invoiceNumber: { startsWith: prefix } },
      orderBy: { invoiceNumber: 'desc' },
      select: { invoiceNumber: true },
    });
    const seq = last ? parseInt(last.invoiceNumber.slice(prefix.length), 10) + 1 : 1;
    return `${prefix}${String(seq).padStart(5, '0')}`;
  }
}

export const salesService = new SalesService();

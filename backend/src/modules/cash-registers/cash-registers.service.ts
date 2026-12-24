/**
 * Cash Register / Shift Service
 * =============================
 * Manages open/close of cash drawer sessions per cashier + branch.
 * Provides expected cash calculation from completed sales in the session window.
 */

import { Prisma, PaymentMethod } from '@prisma/client';
import { prisma, lockLedger } from '../../shared/db.js';
import { AppError } from '../../shared/errors/AppError.js';
import { assertBranchAccess } from '../../shared/authorization/branch.js';


export class CashRegistersService {
  /**
   * Open a new cash register session for a user at a branch.
   * Only one open session per user is allowed.
   */
  async open(params: {
    branchId: string;
    userId: string;
    openingFloat: number;
    notes?: string;
  }) {
    return prisma.$transaction(async (tx) => {
    await lockLedger(tx);
    // Ensure no open session already exists for this user
    const existing = await tx.cashRegister.findFirst({
      where: {
        userId: params.userId,
        closedAt: null,
      },
    });

    if (existing) {
      throw new AppError(
        'You already have an open cash register session. Close it before opening a new one.',
        409
      );
    }

    // Validate branch exists
    const branch = await tx.branch.findUnique({ where: { id: params.branchId } });
    if (!branch || !branch.isActive) {
      throw new AppError('Branch not found or inactive', 404);
    }

    return tx.cashRegister.create({
      data: {
        branchId: params.branchId,
        userId: params.userId,
        openingFloat: new Prisma.Decimal(params.openingFloat),
        notes: params.notes,
      },
      include: {
        branch: { select: { id: true, code: true, name: true } },
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    });
  }

  /**
   * Get the currently open session for a user (or null).
   */
  async getOpenSession(userId: string) {
    return prisma.cashRegister.findFirst({
      where: { userId, closedAt: null },
      include: {
        branch: { select: { id: true, code: true, name: true } },
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { openedAt: 'desc' },
    });
  }

  /**
   * Close a cash register session.
   * Calculates expected cash from cash payments during the session.
   *
   * Branch isolation: non-admin users can only close sessions from their
   * own branch.
   */
  async close(params: {
    registerId: string;
    user: { userId: string; role: string; branchId?: string | null };
    closingCash: number;
    notes?: string;
    isManagerOverride?: boolean;
  }) {
    return prisma.$transaction(async (tx) => {
    await lockLedger(tx);
    const register = await tx.cashRegister.findUnique({
      where: { id: params.registerId },
    });

    if (!register) {
      throw new AppError('Cash register session not found', 404);
    }

    // Branch isolation
    assertBranchAccess(
      { role: params.user.role, branchId: params.user.branchId },
      register.branchId,
    );

    if (register.closedAt) {
      throw new AppError('This session is already closed', 400);
    }
    if (register.userId !== params.user.userId && !params.isManagerOverride) {
      throw new AppError('You can only close your own cash register session', 403);
    }

    // Opening float + every cash payment of this session. Payments hold the money
    // kept (without change); refunds and voids are negative payments.
    const cash = await tx.salePayment.aggregate({
      where: { cashRegisterId: register.id, method: PaymentMethod.CASH },
      _sum: { amount: true },
    });
    const expectedCash = register.openingFloat.add(cash._sum.amount ?? 0);

    const closingCash = new Prisma.Decimal(params.closingCash);
    const difference = closingCash.sub(expectedCash);

    return tx.cashRegister.update({
      where: { id: params.registerId },
      data: {
        closingCash,
        expectedCash,
        difference,
        closedAt: new Date(),
        notes: params.notes ?? register.notes,
      },
      include: {
        branch: { select: { id: true, code: true, name: true } },
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    });
  }

  /**
   * Get a summary of sales activity during an open or closed session.
   *
   * Branch isolation: non-admin users can only read sessions from their
   * own branch.
   */
  async getSessionSummary(params: {
    registerId: string;
    user: { userId: string; role: string; branchId?: string | null };
  }) {
    const register = await prisma.cashRegister.findUnique({
      where: { id: params.registerId },
      include: {
        branch: { select: { id: true, code: true, name: true } },
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });

    if (!register) {
      throw new AppError('Cash register session not found', 404);
    }

    // Branch isolation
    assertBranchAccess(
      { role: params.user.role, branchId: params.user.branchId },
      register.branchId,
    );

    const [byMethod, sales] = await Promise.all([
      prisma.salePayment.groupBy({
        by: ['method'],
        where: { cashRegisterId: register.id },
        _sum: { amount: true },
      }),
      prisma.sale.findMany({
        where: { payments: { some: { cashRegisterId: register.id } } },
        select: { id: true, invoiceNumber: true, status: true, totalAmount: true, paymentMethod: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const byPaymentMethod = Object.fromEntries(byMethod.map((m) => [m.method, m._sum.amount ?? new Prisma.Decimal(0)]));
    const voidCount = sales.filter((s) => s.status === 'VOIDED').length;

    return {
      register,
      summary: {
        // Money taken minus money returned in this session
        totalSales: Object.values(byPaymentMethod).reduce((a, b) => a.add(b), new Prisma.Decimal(0)),
        saleCount: sales.length - voidCount,
        voidCount,
        byPaymentMethod,
        expectedCash: register.openingFloat.add(byPaymentMethod.CASH ?? 0),
      },
      sales,
    };
  }

  /**
   * List recent sessions (for managers / admin).
   */
  async list(params: {
    branchId?: string;
    userId?: string;
    openOnly?: boolean;
    page?: number;
    limit?: number;
  }) {
    const page = params.page ?? 1;
    const limit = Math.min(params.limit ?? 20, 50);
    const skip = (page - 1) * limit;

    const where: Prisma.CashRegisterWhereInput = {};
    if (params.branchId) where.branchId = params.branchId;
    if (params.userId) where.userId = params.userId;
    if (params.openOnly) where.closedAt = null;

    const [items, total] = await Promise.all([
      prisma.cashRegister.findMany({
        where,
        include: {
          branch: { select: { id: true, code: true, name: true } },
          user: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
        orderBy: { openedAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.cashRegister.count({ where }),
    ]);

    return {
      items,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    };
  }
}

export const cashRegistersService = new CashRegistersService();

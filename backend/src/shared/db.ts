import { Prisma, PrismaClient } from '@prisma/client';

/** One client (one connection pool) for the whole server. */
export const prisma = new PrismaClient({
  transactionOptions: { maxWait: 15_000, timeout: 20_000 },
});

/**
 * Serializes everything that moves stock, cash or document numbers, until the
 * transaction ends. Call it first in the transaction. This is what keeps two
 * tills from selling the same last item or taking the same invoice number.
 */
export async function lockLedger(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(7305001)`;
}

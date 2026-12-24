import { Prisma } from '@prisma/client';

/** Writes one line to the audit log, in the caller's transaction. */
export function audit(
  tx: Prisma.TransactionClient,
  entry: { userId: string; action: string; entity: string; entityId?: string; oldValues?: unknown; newValues?: unknown },
) {
  const json = (v: unknown) =>
    v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);
  return tx.auditLog.create({
    data: { ...entry, oldValues: json(entry.oldValues), newValues: json(entry.newValues) },
  });
}

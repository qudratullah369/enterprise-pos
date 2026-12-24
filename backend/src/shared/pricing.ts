import { Prisma } from '@prisma/client';
import { AppError } from './errors/AppError.js';

type Num = Prisma.Decimal | number | string;
interface Profile { code: string; rate: Num; inclusive: boolean; isActive: boolean }

export const round2 = (n: Prisma.Decimal) => n.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/**
 * Tax that applies to a product at a branch.
 * Priority: product profile, then the product's own rate, then the branch profile.
 */
export function resolveTax(
  product: { taxRate: Num; taxProfile?: Profile | null },
  branch?: { taxProfile?: Profile | null } | null,
): { rate: Prisma.Decimal; inclusive: boolean; source: string } {
  if (product.taxProfile?.isActive) {
    const p = product.taxProfile;
    return { rate: new Prisma.Decimal(p.rate), inclusive: p.inclusive, source: `product-profile:${p.code}` };
  }
  const own = new Prisma.Decimal(product.taxRate);
  if (own.gt(0)) return { rate: own, inclusive: false, source: 'product.taxRate' };
  if (branch?.taxProfile?.isActive) {
    const p = branch.taxProfile;
    return { rate: new Prisma.Decimal(p.rate), inclusive: p.inclusive, source: `branch-profile:${p.code}` };
  }
  return { rate: new Prisma.Decimal(0), inclusive: false, source: 'none' };
}

/**
 * Money for one sale line, rounded to 2 decimals per line.
 * frontend/src/utils/pricing.ts must give the same numbers.
 */
export function priceLine(line: { quantity: Num; unitPrice: Num; discount?: Num; rate: Num; inclusive: boolean }) {
  const amount = round2(new Prisma.Decimal(line.quantity).mul(line.unitPrice)).sub(round2(new Prisma.Decimal(line.discount ?? 0)));
  if (amount.lt(0)) throw new AppError('Discount is more than the line amount', 400);
  const rate = new Prisma.Decimal(line.rate);
  if (line.inclusive) {
    const net = round2(amount.mul(100).div(rate.add(100)));
    return { net, tax: amount.sub(net), total: amount };
  }
  const tax = round2(amount.mul(rate).div(100));
  return { net: amount, tax, total: amount.add(tax) };
}

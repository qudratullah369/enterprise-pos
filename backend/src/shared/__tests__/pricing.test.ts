import { describe, expect, it } from 'vitest';
import { priceLine as server, resolveTax } from '../pricing.js';
import { dayRange, localDate } from '../dates.js';

// The website is a separate project, so load its copy by path
const { priceLine: till } = await import(new URL('../../../../frontend/src/utils/pricing.ts', import.meta.url).href);

describe('till and server agree on money', () => {
  it('gives the same net, tax and total for many lines', () => {
    for (const quantity of [1, 2, 3, 7, 0.25, 1.375, 12.5]) {
      for (const unitPrice of [0.01, 0.99, 1.2, 1.15, 33.33, 1250.75]) {
        for (const rate of [0, 5, 7.25, 17]) {
          for (const inclusive of [false, true]) {
            const line = { quantity, unitPrice, discount: 0, rate, inclusive };
            const s = server(line);
            expect({ line, ...till(line) }).toEqual({
              line, net: Number(s.net), tax: Number(s.tax), total: Number(s.total),
            });
          }
        }
      }
    }
  });
});

describe('resolveTax', () => {
  const vat = { code: 'VAT', rate: 17, inclusive: false, isActive: true };
  it('product profile, then own rate, then branch', () => {
    expect(resolveTax({ taxRate: 5, taxProfile: vat }).source).toBe('product-profile:VAT');
    expect(resolveTax({ taxRate: 5 }, { taxProfile: vat }).source).toBe('product.taxRate');
    expect(resolveTax({ taxRate: 0 }, { taxProfile: vat }).source).toBe('branch-profile:VAT');
    expect(resolveTax({ taxRate: 0 }, { taxProfile: { ...vat, isActive: false } }).source).toBe('none');
  });
});

describe('business day', () => {
  it('uses local dates and refuses impossible ones', () => {
    const { start, end } = dayRange('2026-12-24');
    expect(localDate(start)).toBe('2026-12-24');
    expect(localDate(end)).toBe('2026-12-25');
    expect(() => dayRange('2026-02-31')).toThrow();
    expect(() => dayRange('abc')).toThrow();
  });
});

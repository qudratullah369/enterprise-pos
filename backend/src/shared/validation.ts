import { z } from 'zod';

/** Ids are opaque: most are cuids, seeded rows have readable ids. */
export const idSchema = z.string().min(1).max(64);

export const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(72);

const positiveInt = (value: unknown, fallback: number) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export function pageQuery(query: Record<string, unknown>, defaultLimit: number) {
  return {
    page: Math.min(positiveInt(query.page, 1), 1_000_000),
    limit: positiveInt(query.limit, defaultLimit),
  };
}

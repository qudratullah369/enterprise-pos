import { AppError } from './errors/AppError.js';

/** Calendar date in the server's time zone (set TZ), not in UTC. */
export function localDate(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Start and end (exclusive) of a business day given as YYYY-MM-DD. */
export function dayRange(date = localDate()): { date: string; start: Date; end: Date } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const start = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(NaN);
  if (Number.isNaN(start.getTime()) || localDate(start) !== date) {
    throw new AppError('Invalid date, use YYYY-MM-DD', 400);
  }
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { date, start, end };
}

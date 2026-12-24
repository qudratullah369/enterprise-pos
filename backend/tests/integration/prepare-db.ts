import { execSync } from 'node:child_process';
import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';

/** Migrates and empties the test database, and points the tests at it. */
export default async function prepare() {
  config({ quiet: true });
  let url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const u = new URL(process.env.DATABASE_URL ?? '');
    u.pathname = '/pos_enterprise_test';
    url = u.toString();
  }
  if (!new URL(url).pathname.endsWith('_test')) throw new Error('The test database name must end in _test');
  process.env.DATABASE_URL = url;

  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
  const db = new PrismaClient({ datasourceUrl: url });
  const tables = await db.$queryRaw<Array<{ t: string }>>`
    SELECT quote_ident(tablename) AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => x.t).join(', ')} CASCADE`);
  await db.$disconnect();
}

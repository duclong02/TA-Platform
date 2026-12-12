// Prisma CLI configuration (Prisma 7, ADR-0013). Only the CLI reads this file.
// `prisma migrate deploy` connects with DATABASE_URL_UNPOOLED: the direct (non-pooled) Neon URL,
// a GitHub Environment secret used only by the CI migrate step (ADR-0017), or the local compose
// database. The running app never reads it: its URL comes from the mounted secret file (T-005).
import { defineConfig } from 'prisma/config';

const url = process.env.DATABASE_URL_UNPOOLED;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  ...(url ? { datasource: { url } } : {}),
});

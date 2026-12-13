import { dropDatabase } from './db.mjs';

export default async function globalTeardown() {
  const name = process.env.INT_DATABASE_NAME;
  if (!name || process.env.INT_KEEP_DATABASE === 'true') return;
  await dropDatabase(name);
}

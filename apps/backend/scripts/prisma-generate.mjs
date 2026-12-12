// `prisma generate` without any engine download (T-006). Prisma 7's client is Rust-free: the
// query compiler is WebAssembly shipped in the npm packages and the app talks to Postgres through
// @prisma/adapter-pg. Generation itself never runs the schema engine, but the CLI still tries to
// download it at start-up unless PRISMA_SCHEMA_ENGINE_BINARY names one; we point it at a stub that
// refuses to run, so generation works on machines that cannot reach binaries.prisma.sh.
// `prisma migrate deploy` (CI migrate step, ADR-0013) does need the real schema engine and is not
// affected: it is run without this wrapper.
import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';

const stub = fileURLToPath(new URL('./schema-engine-stub.sh', import.meta.url));
const env = {
  ...process.env,
  PRISMA_SCHEMA_ENGINE_BINARY: process.env.PRISMA_SCHEMA_ENGINE_BINARY ?? stub,
};
const r = spawnSync('pnpm', ['exec', 'prisma', 'generate', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
});
process.exit(r.status ?? 1);

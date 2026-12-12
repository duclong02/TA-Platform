// Proves the generated types compile under each app's own compiler options (T-003 "compile in both apps").
// Writes a throw-away tsconfig that extends the app's tsconfig and includes only the contract types.
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
let failed = false;
for (const app of ['backend', 'frontend']) {
  const dir = mkdtempSync(join(tmpdir(), `contract-${app}-`));
  const cfg = join(dir, 'tsconfig.json');
  writeFileSync(
    cfg,
    JSON.stringify({
      extends: join(root, 'apps', app, 'tsconfig.json'),
      compilerOptions: {
        noEmit: true,
        incremental: false,
        rootDir: root,
        plugins: [],
        typeRoots: [
          join(root, 'apps', app, 'node_modules', '@types'),
          join(root, 'node_modules', '@types'),
        ],
      },
      include: [join(root, 'contracts', 'src', 'index.ts')],
      exclude: [],
    }),
  );
  const r = spawnSync(process.execPath, [tsc, '-p', cfg], { encoding: 'utf8' });
  rmSync(dir, { recursive: true, force: true });
  console.log(`${app}: ${r.status === 0 ? 'ok' : 'FAILED'}`);
  if (r.status !== 0) {
    failed = true;
    console.error(r.stdout || r.stderr);
  }
}
process.exit(failed ? 1 : 0);

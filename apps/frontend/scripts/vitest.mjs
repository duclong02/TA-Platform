// `pnpm test -- shell states` passes a literal `--` that vitest would read as "end of filters".
// Drop it so the words after it filter test files; a filter that matches no file fails the run.
import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';

const bin = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const args = process.argv.slice(2).filter((a) => a !== '--');
const r = spawnSync(process.execPath, [bin, 'run', ...args], { stdio: 'inherit' });
process.exit(r.status ?? 1);

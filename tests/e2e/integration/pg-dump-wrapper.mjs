// The pg_dump test double of plan T-053: the real pg_dump, recorded and able to fail.
//   node pg-dump-wrapper.mjs <control dir> <real pg_dump> <pg_dump args...>
// <control dir>/mode: "ok" (default) | "exit" (writes part of a dump, exits 1) |
//                     "empty" (writes nothing, exits 0)
// <control dir>/calls.log: one line per call.
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [control, real, ...args] = process.argv.slice(2);
appendFileSync(join(control, 'calls.log'), 'call\n');
let mode = 'ok';
try {
  mode = readFileSync(join(control, 'mode'), 'utf8').trim();
} catch {
  // no mode file: ok
}

/** The output file named by -f/--file, if the caller does not read stdout. */
function outputFile() {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-f' || args[i] === '--file') return args[i + 1];
    if (args[i].startsWith('--file=')) return args[i].slice('--file='.length);
  }
  return undefined;
}

if (mode === 'ok') {
  const r = spawnSync(real, args, { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
const out = outputFile();
if (mode === 'empty') {
  if (out) writeFileSync(out, '');
  process.exit(0);
}
if (out) writeFileSync(out, 'PGDMP partial');
else process.stdout.write('PGDMP partial');
process.stderr.write('pg_dump test double: asked to fail\n');
process.exit(1);

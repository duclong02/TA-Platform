// Run in the image's production-dependency stage (T-036): `pnpm install --prod` still installs the
// OPTIONAL peers the lockfile resolved (@prisma/client -> prisma CLI, Studio, React, TypeScript,
// ...), none of which the running backend uses. This keeps only what is reachable from the
// package's `dependencies` through dependencies, optionalDependencies and required peers, and
// deletes every other entry of the pnpm store plus the links that then dangle.
//   node prune-prod-modules.mjs <package dir>     (store: <package dir>/../../node_modules/.pnpm)
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const app = realpathSync(resolve(process.argv[2] ?? '.'));
const store = realpathSync(resolve(app, '../../node_modules/.pnpm'));
const manifest = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
/** The store entry (`.pnpm/<id>`) a package directory belongs to. */
const entryOf = (dir) => dir.slice(store.length + 1).split(sep)[0];

const keep = new Set();
const seen = new Set();
const queue = [];

function visit(link, name, required) {
  if (!existsSync(link)) {
    if (required) {
      console.error(`prune-prod-modules: required dependency ${name} is not installed (${link})`);
      process.exit(1);
    }
    return;
  }
  const dir = realpathSync(link);
  if (seen.has(dir)) return;
  seen.add(dir);
  keep.add(entryOf(dir));
  queue.push({ dir, name });
}

for (const name of Object.keys(manifest(app).dependencies ?? {}))
  visit(join(app, 'node_modules', name), name, true);

while (queue.length > 0) {
  const { dir, name } = queue.pop();
  const m = manifest(dir);
  // Dependencies sit beside the package in its store entry: <entry>/node_modules/<dep>.
  const siblings = join(store, entryOf(dir), 'node_modules');
  const required = Object.keys(m.dependencies ?? {});
  const peers = Object.keys(m.peerDependencies ?? {}).filter(
    (p) => m.peerDependenciesMeta?.[p]?.optional !== true,
  );
  for (const d of [...required, ...peers]) if (d !== name) visit(join(siblings, d), d, true);
  for (const d of Object.keys(m.optionalDependencies ?? {})) visit(join(siblings, d), d, false);
}

let removed = 0;
for (const id of readdirSync(store)) {
  if (id === 'node_modules' || keep.has(id) || !lstatSync(join(store, id)).isDirectory()) continue;
  rmSync(join(store, id), { recursive: true, force: true });
  removed += 1;
}

function dropDanglingLinks(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) {
      if (!existsSync(p)) rmSync(p, { force: true });
    } else if (e.isDirectory()) dropDanglingLinks(p);
  }
}
dropDanglingLinks(resolve(store, '..'));
dropDanglingLinks(join(app, 'node_modules'));
console.log(`prune-prod-modules: kept ${keep.size}, removed ${removed}`);

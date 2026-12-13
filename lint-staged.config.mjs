// lint-staged config (T-002): format, lint and typecheck of the packages touched by a commit.
// Runs from .husky/pre-commit; gitleaks and the repository guard run after it in the same hook.
// Steps for one file type run in order (format, then lint, then typecheck); file types run in parallel.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname);
const toPosix = (p) => p.split(sep).join('/');
const quote = (f) => JSON.stringify(f);

/** Nearest workspace package directory (relative, posix) that owns the file; null for root files. */
function owningPackage(file) {
  let dir = dirname(resolve(file));
  while (dir.startsWith(ROOT) && dir !== ROOT) {
    if (existsSync(join(dir, 'package.json'))) return toPosix(relative(ROOT, dir));
    dir = dirname(dir);
  }
  return null;
}

function groupByPackage(files) {
  const groups = new Map();
  for (const f of files) {
    const p = owningPackage(f);
    groups.set(p, [...(groups.get(p) ?? []), f]);
  }
  return groups;
}

const hasScript = (pkg, name) =>
  Boolean(JSON.parse(readFileSync(join(ROOT, pkg, 'package.json'), 'utf8')).scripts?.[name]);

/** ESLint from the owning package's directory, so a package's own eslint.config wins (as in `pnpm -r lint`). */
function lint(files) {
  return [...groupByPackage(files)].map(([pkg, fs]) => {
    const args = `eslint --no-warn-ignored ${fs.map(quote).join(' ')}`;
    return pkg ? `pnpm --filter ./${pkg} exec ${args}` : args;
  });
}

/** `pnpm typecheck` once per touched package; everything when the shared base config changes. */
function typecheck(files) {
  const rel = files.map((f) => toPosix(relative(ROOT, resolve(f))));
  if (rel.includes('tsconfig.base.json')) return ['pnpm -r typecheck'];
  return [...groupByPackage(files).keys()]
    .filter((p) => p && hasScript(p, 'typecheck'))
    .sort()
    .map((p) => `pnpm --filter ./${p} typecheck`);
}

const tsconfigOnly = (files) =>
  typecheck(files.filter((f) => /(^|[/\\])tsconfig[^/\\]*\.json$/.test(f)));

export default {
  '*.{ts,tsx,mts,cts}': ['prettier --write', lint, typecheck],
  '*.{js,jsx,mjs,cjs}': ['prettier --write', lint],
  '*.json': ['prettier --write', tsconfigOnly],
  '!(*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,json})': 'prettier --write --ignore-unknown',
};

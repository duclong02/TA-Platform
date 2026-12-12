// NFR-001 / TC-100: apps/backend and apps/frontend must not depend on or import each other.
// Usage: node scripts/check-boundaries.mjs            (checks both apps)
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '..', '..');
const apps = { backend: 'frontend', frontend: 'backend' };
const skipDirs = new Set(['node_modules', 'dist', '.next', 'out', 'coverage']);
const exts = /\.(?:[cm]?[jt]sx?)$/;
const problems = [];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (exts.test(name)) out.push(p);
  }
  return out;
}

for (const [app, other] of Object.entries(apps)) {
  const appDir = join(root, 'apps', app);
  if (!existsSync(appDir)) continue;
  const pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
  for (const field of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    for (const dep of Object.keys(pkg[field] ?? {})) {
      if (dep === `@tahub/${other}`)
        problems.push(`apps/${app}/package.json ${field} lists ${dep}`);
    }
  }
  const spec = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
  for (const file of walk(appDir)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(spec)) {
      const s = m[1];
      let bad = s === `@tahub/${other}` || s.startsWith(`@tahub/${other}/`);
      if (!bad && s.startsWith('.')) {
        const target = resolve(file, '..', s);
        bad =
          !relative(join(root, 'apps', other), target).startsWith('..' + sep) &&
          relative(join(root, 'apps', other), target) !== '..';
      }
      if (!bad && /(^|\/)apps\/(backend|frontend)(\/|$)/.test(s) && s.includes(`apps/${other}`))
        bad = true;
      if (bad) problems.push(`${relative(root, file)} imports "${s}" (crosses into apps/${other})`);
    }
  }
}

if (problems.length) {
  console.error('Boundary violations (NFR-001):\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log('boundaries ok: no import or dependency between apps/backend and apps/frontend');

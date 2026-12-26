// scripts/prune-prod-modules.mjs (T-036): the image keeps only what the backend can reach through
// dependencies, optionalDependencies and REQUIRED peers; optional peers that pnpm installed from
// the lockfile (the Prisma CLI, TypeScript, ...) are removed. Runs the script on a fake pnpm
// layout.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/prune-prod-modules.mjs', import.meta.url));

let root: string;
const store = () => join(root, 'node_modules/.pnpm');
const entry = (name: string) => join(store(), `${name.replace('/', '+')}@1.0.0`);
const pkg = (name: string) => join(entry(name), 'node_modules', name);

function add(name: string, manifest: Record<string, unknown> = {}): void {
  mkdirSync(pkg(name), { recursive: true });
  writeFileSync(join(pkg(name), 'package.json'), JSON.stringify({ name, ...manifest }));
}
function link(from: string, to: string): void {
  mkdirSync(dirname(from), { recursive: true });
  symlinkSync(relative(dirname(from), to), from);
}
/** `dependency` as a sibling of `name` inside name's store entry, as pnpm lays it out. */
const dep = (name: string, dependency: string) =>
  link(join(entry(name), 'node_modules', dependency), pkg(dependency));

function prune() {
  return spawnSync(process.execPath, [SCRIPT, join(root, 'apps/backend')], { encoding: 'utf8' });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tahub-prune-'));
  mkdirSync(join(root, 'apps/backend'), { recursive: true });
  writeFileSync(
    join(root, 'apps/backend/package.json'),
    JSON.stringify({ dependencies: { '@acme/client': '1' }, devDependencies: { cli: '1' } }),
  );
  add('@acme/client', {
    dependencies: { runtime: '1' },
    optionalDependencies: { 'not-installed': '1' },
    peerDependencies: { cli: '1', needed: '1' },
    peerDependenciesMeta: { cli: { optional: true } },
  });
  add('runtime');
  add('needed');
  add('cli', { dependencies: { studio: '1' } });
  add('studio');
  dep('@acme/client', 'runtime');
  dep('@acme/client', 'needed');
  dep('@acme/client', 'cli');
  dep('cli', 'studio');
  link(join(root, 'apps/backend/node_modules/@acme/client'), pkg('@acme/client'));
  link(join(store(), 'node_modules/studio'), pkg('studio'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('prune-prod-modules', () => {
  it('removes what only an optional peer leads to, and the links left dangling', () => {
    const r = prune();
    expect(r.status).toBe(0);
    for (const kept of ['@acme/client', 'runtime', 'needed'])
      expect(existsSync(pkg(kept))).toBe(true);
    for (const gone of ['cli', 'studio']) expect(existsSync(entry(gone))).toBe(false);
    expect(spawnSync('find', [root, '-xtype', 'l'], { encoding: 'utf8' }).stdout).toBe('');
    expect(r.stdout).toMatch(/kept 3, removed 2/);
  });

  it('fails when a required dependency is missing instead of shipping a broken image', () => {
    rmSync(entry('runtime'), { recursive: true, force: true });
    const r = prune();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('runtime');
  });
});

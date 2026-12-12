// TC-105 (frontend part) / NFR-007 / ADR-0003: static export only, no server features in source.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else out.push(p);
  }
  return out;
}

describe('shell static export', () => {
  it('next.config is output: export with no rewrites, redirects or headers', async () => {
    const configPath: string = '../../next.config.mjs';
    const cfg = ((await import(configPath)) as { default: Record<string, unknown> }).default;
    expect(cfg.output).toBe('export');
    for (const key of ['rewrites', 'redirects', 'headers']) expect(cfg[key]).toBeUndefined();
  });
  it('has no middleware or proxy file', () => {
    for (const f of ['middleware', 'proxy'])
      for (const base of [root, join(root, 'src')])
        for (const ext of ['.ts', '.js', '.mjs'])
          expect(existsSync(join(base, f + ext)), `${f}${ext}`).toBe(false);
  });
  it('has no dynamic route segments, server actions or request-time APIs', () => {
    const src = files(join(root, 'src'));
    const appDirs = src.filter((p) => p.includes(`${join('src', 'app')}`));
    expect(appDirs.filter((p) => /\[[^\]]+\]/.test(p))).toEqual([]);
    for (const p of src.filter((f) => /\.(tsx?|mjs)$/.test(f) && !f.endsWith('.test.ts'))) {
      const text = readFileSync(p, 'utf8');
      expect(text, p).not.toMatch(/['"]use server['"]/);
      expect(text, p).not.toMatch(/from ['"]next\/headers['"]/);
    }
  });
});

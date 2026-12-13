#!/usr/bin/env node
// Runs a pinned gitleaks binary (T-002, TC-111). Arguments are passed through to gitleaks.
//
// Resolution order:
//   1. GITLEAKS_BIN (absolute path to a gitleaks binary you installed yourself, e.g. offline)
//   2. the cached pinned release: <cache>/gitleaks/<version>/gitleaks
//   3. download the pinned release from GitHub, verify its SHA-256 against the value below, cache it
// <cache> is TAHUB_CACHE_DIR, else $XDG_CACHE_HOME/tahub, else ~/.cache/tahub.
// Fails closed: if no verified binary is available the script exits 2, so the commit is refused.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const VERSION = '8.30.1';
// From https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_checksums.txt
const SHA256 = {
  'linux-x64': '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
  'linux-arm64': 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
  'darwin-x64': 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709',
  'darwin-arm64': 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
};

function fail(msg) {
  console.error(`gitleaks: ${msg}`);
  process.exit(2);
}

function resolveBinary() {
  if (process.env.GITLEAKS_BIN) {
    if (!existsSync(process.env.GITLEAKS_BIN))
      fail(`GITLEAKS_BIN not found: ${process.env.GITLEAKS_BIN}`);
    return process.env.GITLEAKS_BIN;
  }
  const platform = `${process.platform}-${process.arch}`;
  const sha = SHA256[platform];
  if (!sha)
    fail(`no pinned release for ${platform}; install gitleaks ${VERSION} and set GITLEAKS_BIN`);
  const cacheRoot =
    process.env.TAHUB_CACHE_DIR ??
    join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'tahub');
  const dir = join(cacheRoot, 'gitleaks', VERSION);
  const bin = join(dir, 'gitleaks');
  if (existsSync(bin)) return bin;

  const asset = `gitleaks_${VERSION}_${platform.replace('-', '_')}.tar.gz`;
  const url = `https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${asset}`;
  mkdirSync(join(cacheRoot, 'gitleaks'), { recursive: true });
  const tmp = mkdtempSync(join(cacheRoot, 'gitleaks', '.dl-'));
  try {
    console.error(`gitleaks: downloading pinned v${VERSION} (${asset})`);
    const archive = join(tmp, asset);
    try {
      execFileSync('curl', ['-fsSL', '--retry', '2', '-o', archive, url], { stdio: 'inherit' });
    } catch {
      fail(`download failed (${url}); install gitleaks ${VERSION} yourself and set GITLEAKS_BIN`);
    }
    const got = createHash('sha256').update(readFileSync(archive)).digest('hex');
    if (got !== sha) fail(`checksum mismatch for ${asset}: expected ${sha}, got ${got}`);
    const out = join(tmp, 'out');
    mkdirSync(out);
    execFileSync('tar', ['-xzf', archive, '-C', out, 'gitleaks']);
    chmodSync(join(out, 'gitleaks'), 0o755);
    if (!existsSync(dir)) renameSync(out, dir);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return bin;
}

const bin = resolveBinary();
const r = spawnSync(bin, process.argv.slice(2), { stdio: 'inherit' });
if (r.error) fail(`cannot run ${bin}: ${r.error.message}`);
process.exit(r.status ?? 2);

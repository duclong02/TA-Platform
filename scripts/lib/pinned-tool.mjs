// Resolves a pinned release binary of a CLI tool (gitleaks T-002, actionlint T-009).
//
// Resolution order:
//   1. <envVar> (absolute path to a binary you installed yourself, e.g. offline)
//   2. the cached pinned release: <cache>/<name>/<version>/<name>
//   3. download the pinned release archive from GitHub, verify its SHA-256 against the pinned
//      value, extract the binary, cache it
// <cache> is TAHUB_CACHE_DIR, else $XDG_CACHE_HOME/tahub, else ~/.cache/tahub.
// Fails closed: if no verified binary is available the process exits 2.
import { execFileSync } from 'node:child_process';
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

/**
 * @param {object} tool
 * @param {string} tool.name      binary name inside the archive and cache folder
 * @param {string} tool.version   pinned version
 * @param {string} tool.envVar    override variable with an absolute path to a binary
 * @param {Record<string, string>} tool.sha256  archive SHA-256 per `${process.platform}-${process.arch}`
 * @param {(platform: string) => string} tool.asset  archive file name for a platform key
 * @param {(asset: string) => string} tool.url       download URL of an archive
 * @returns {string} absolute path of a verified binary
 */
export function resolvePinnedTool(tool) {
  const { name, version, envVar } = tool;
  const fail = (msg) => {
    console.error(`${name}: ${msg}`);
    process.exit(2);
  };
  if (process.env[envVar]) {
    if (!existsSync(process.env[envVar])) fail(`${envVar} not found: ${process.env[envVar]}`);
    return process.env[envVar];
  }
  const platform = `${process.platform}-${process.arch}`;
  const sha = tool.sha256[platform];
  if (!sha) fail(`no pinned release for ${platform}; install ${name} ${version} and set ${envVar}`);
  const cacheRoot =
    process.env.TAHUB_CACHE_DIR ??
    join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'tahub');
  const dir = join(cacheRoot, name, version);
  const bin = join(dir, name);
  if (existsSync(bin)) return bin;

  const asset = tool.asset(platform);
  const url = tool.url(asset);
  mkdirSync(join(cacheRoot, name), { recursive: true });
  const tmp = mkdtempSync(join(cacheRoot, name, '.dl-'));
  try {
    console.error(`${name}: downloading pinned v${version} (${asset})`);
    const archive = join(tmp, asset);
    try {
      execFileSync('curl', ['-fsSL', '--retry', '2', '-o', archive, url], { stdio: 'inherit' });
    } catch {
      fail(`download failed (${url}); install ${name} ${version} yourself and set ${envVar}`);
    }
    const got = createHash('sha256').update(readFileSync(archive)).digest('hex');
    if (got !== sha) fail(`checksum mismatch for ${asset}: expected ${sha}, got ${got}`);
    const out = join(tmp, 'out');
    mkdirSync(out);
    execFileSync('tar', ['-xzf', archive, '-C', out, name]);
    chmodSync(join(out, name), 0o755);
    if (!existsSync(dir)) renameSync(out, dir);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return bin;
}

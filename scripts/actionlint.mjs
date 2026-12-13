#!/usr/bin/env node
// pnpm lint:workflows — runs a pinned actionlint over .github/workflows (T-009).
// Arguments are passed through to actionlint (default: all workflow files).
// Binary resolution (ACTIONLINT_BIN override, cache, verified download): scripts/lib/pinned-tool.mjs.
// actionlint runs shellcheck on `run:` scripts when a shellcheck binary is on PATH (GitHub's
// ubuntu runners have one); without it, the shell checks are skipped and the rest still runs.
import { spawnSync } from 'node:child_process';
import { resolvePinnedTool } from './lib/pinned-tool.mjs';

const VERSION = '1.7.12';
const ARCH = { x64: 'amd64', arm64: 'arm64' };
const bin = resolvePinnedTool({
  name: 'actionlint',
  version: VERSION,
  envVar: 'ACTIONLINT_BIN',
  // From https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_checksums.txt
  sha256: {
    'linux-x64': '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8',
    'linux-arm64': '325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6',
    'darwin-x64': '5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644',
    'darwin-arm64': 'aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f',
  },
  asset: (platform) => {
    const [os, arch] = platform.split('-');
    return `actionlint_${VERSION}_${os}_${ARCH[arch]}.tar.gz`;
  },
  url: (asset) => `https://github.com/rhysd/actionlint/releases/download/v${VERSION}/${asset}`,
});

const args = process.argv.slice(2).filter((a, i) => !(a === '--' && i === 0));
const r = spawnSync(bin, args, { stdio: 'inherit' });
if (r.error) {
  console.error(`actionlint: cannot run ${bin}: ${r.error.message}`);
  process.exit(2);
}
process.exit(r.status ?? 2);

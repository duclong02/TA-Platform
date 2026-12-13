#!/usr/bin/env node
// Runs a pinned gitleaks binary (T-002, TC-111). Arguments are passed through to gitleaks.
// Binary resolution (GITLEAKS_BIN override, cache, verified download): scripts/lib/pinned-tool.mjs.
// Fails closed: if no verified binary is available the script exits 2, so the commit is refused.
import { spawnSync } from 'node:child_process';
import { resolvePinnedTool } from './lib/pinned-tool.mjs';

const VERSION = '8.30.1';
const bin = resolvePinnedTool({
  name: 'gitleaks',
  version: VERSION,
  envVar: 'GITLEAKS_BIN',
  // From https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_checksums.txt
  sha256: {
    'linux-x64': '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
    'linux-arm64': 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
    'darwin-x64': 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709',
    'darwin-arm64': 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
  },
  asset: (platform) => `gitleaks_${VERSION}_${platform.replace('-', '_')}.tar.gz`,
  url: (asset) => `https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${asset}`,
});

const r = spawnSync(bin, process.argv.slice(2), { stdio: 'inherit' });
if (r.error) {
  console.error(`gitleaks: cannot run ${bin}: ${r.error.message}`);
  process.exit(2);
}
process.exit(r.status ?? 2);

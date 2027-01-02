#!/usr/bin/env node
// A pinned crane (google/go-containerregistry) for promote-image.sh (T-059): copies an image between
// registries without changing its digest. CRANE_BIN overrides the download.
// https://github.com/google/go-containerregistry/tree/main/cmd/crane
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { resolvePinnedTool } from '../../lib/pinned-tool.mjs';

const VERSION = '0.22.1';
const ASSET = {
  'linux-x64': 'Linux_x86_64',
  'linux-arm64': 'Linux_arm64',
  'darwin-x64': 'Darwin_x86_64',
  'darwin-arm64': 'Darwin_arm64',
};
const bin = resolvePinnedTool({
  name: 'crane',
  version: VERSION,
  envVar: 'CRANE_BIN',
  // From https://github.com/google/go-containerregistry/releases/download/v0.22.1/checksums.txt
  sha256: {
    'linux-x64': '0ab7a1d6932a213aed964ce97666c3077fe691c8606413674a8b3e0b9ec4cda0',
    'linux-arm64': '898c0cff975f898a33e8c4580bdafb0e7c02c7faa33374e946762f97c4ab7110',
    'darwin-x64': '6fedd06a648c11335f0e8b9547e4783002c30e9336047fec292942cd518bb799',
    'darwin-arm64': '2231fc8df8806d20d680ff1225db44e095a55dd6ac1ae8eced4faf4b278b78fb',
  },
  asset: (platform) => `go-containerregistry_${ASSET[platform]}.tar.gz`,
  url: (asset) =>
    `https://github.com/google/go-containerregistry/releases/download/v${VERSION}/${asset}`,
});

const r = spawnSync(bin, process.argv.slice(2), { stdio: 'inherit' });
if (r.error) {
  console.error(`crane: cannot run ${bin}: ${r.error.message}`);
  process.exit(2);
}
process.exit(r.status ?? 2);

// T-010 tests: the flags the installed gcloud lists for a command (`gcloud <command> --help`).
// A command gcloud does not know makes this throw.
import { execFileSync } from 'node:child_process';
import process from 'node:process';

const known = new Map();

export function flagsOf(command) {
  if (!known.has(command)) {
    const help = execFileSync('gcloud', [...command.split(' '), '--help'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        CLOUDSDK_CORE_DISABLE_PROMPTS: '1',
        CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK: '1',
        COLUMNS: '200',
      },
    });
    const flags = new Set(['--project', '--quiet', '--billing-project', '--format']);
    for (const m of help.matchAll(/^\s+(?:\[)?--(\[no-\])?([a-z0-9-]+)/gm)) {
      flags.add(`--${m[2]}`);
      if (m[1]) flags.add(`--no-${m[2]}`);
    }
    known.set(command, flags);
  }
  return known.get(command);
}

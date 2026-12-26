import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Convert `<dir>/<id>.docx` to `<dir>/<id>.doc` with LibreOffice and return the new path. The user
 * profile lives in `dir`, so the run does not depend on a writable HOME for the current uid.
 * soffice can exit 0 without converting, so a missing output is an error too.
 */
export function convertDocxToDoc(dir: string, id: string, command = 'soffice'): string {
  const out = join(dir, `${id}.doc`);
  const r = spawnSync(
    command,
    [
      `-env:UserInstallation=${pathToFileURL(join(dir, 'profile')).href}`,
      '--headless',
      '--convert-to',
      'doc',
      '--outdir',
      dir,
      join(dir, `${id}.docx`),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 120_000 },
  );
  if (r.error === undefined && r.status === 0 && existsSync(out)) return out;
  const why =
    r.error?.message ??
    (r.status === 0 ? `no ${id}.doc written` : `exit ${r.status ?? `signal ${r.signal}`}`);
  const output = [r.stderr, r.stdout]
    .map((s) => (s ?? '').trim())
    .filter((s) => s !== '')
    .join('\n');
  throw new Error(`soffice conversion of ${id}.docx failed: ${why}${output ? `\n${output}` : ''}`);
}

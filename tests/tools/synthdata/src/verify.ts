import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sha256 } from './manifest.ts';
import { MARKER } from './constants.ts';

export interface VerifyResult {
  ok: boolean;
  checked: number;
  errors: string[];
}

interface ManifestFile {
  path: string;
  sha256: string;
  bytes: number;
  marker: string;
}

/** Re-hash every file named in a manifest and check that the marker is present where the manifest says it is. */
export function verifyManifest(manifestPath: string): VerifyResult {
  const errors: string[] = [];
  if (!existsSync(manifestPath))
    return { ok: false, checked: 0, errors: [`manifest not found: ${manifestPath}`] };
  const m = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    marker?: string;
    files: ManifestFile[];
  };
  if (m.marker !== MARKER) errors.push(`manifest lacks the "${MARKER}" marker`);
  const root = dirname(manifestPath);
  for (const f of m.files) {
    const p = join(root, f.path);
    if (!existsSync(p)) {
      errors.push(`missing: ${f.path}`);
      continue;
    }
    const buf = readFileSync(p);
    if (sha256(buf) !== f.sha256) errors.push(`sha256 mismatch: ${f.path}`);
    if (buf.length !== f.bytes) errors.push(`size mismatch: ${f.path}`);
    if (f.marker === 'pdf-info' && !buf.includes(Buffer.from(MARKER)))
      errors.push(`marker missing in PDF info: ${f.path}`);
    if (f.marker === 'docx-core' && !buf.includes(Buffer.from('docProps/core.xml')))
      errors.push(`docx core part missing: ${f.path}`);
    if (f.marker === 'exif' && !buf.includes(Buffer.from(MARKER)))
      errors.push(`marker missing in EXIF: ${f.path}`);
    if (
      f.marker === 'json-field' &&
      !buf.toString('utf8').includes(MARKER) &&
      !f.path.endsWith('.draw.json')
    )
      errors.push(`marker missing in JSON: ${f.path}`);
  }
  // Nothing may sit next to the manifest without being listed (an unlisted file would escape the hash check).
  const listed = new Set(m.files.map((f) => f.path));
  const walk = (dir: string, prefix: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), rel);
      else if (rel !== 'manifest.json' && !listed.has(rel))
        errors.push(`unlisted file next to manifest: ${rel}`);
    }
  };
  walk(root, '');
  return { ok: errors.length === 0, checked: m.files.length, errors };
}

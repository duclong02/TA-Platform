import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GENERATOR_VERSION, MARKER } from './constants.ts';

export interface ManifestEntry {
  path: string;
  sha256: string;
  bytes: number;
  kind: string;
  /** How the SYNTHETIC TEST DATA marker is carried: visible text, pdf-info, docx-core, exif, or manifest (for files that cannot carry one). */
  marker: 'text' | 'pdf-info' | 'docx-core' | 'exif' | 'json-field' | 'manifest-only';
  [k: string]: unknown;
}

export const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

export class OutDir {
  entries: ManifestEntry[] = [];
  readonly root: string;
  constructor(root: string) {
    this.root = root;
    mkdirSync(root, { recursive: true });
  }
  write(
    rel: string,
    data: Uint8Array | string,
    kind: string,
    marker: ManifestEntry['marker'],
    extra: Record<string, unknown> = {},
  ): void {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    const full = join(this.root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, buf);
    this.entries.push({
      path: rel,
      sha256: sha256(buf),
      bytes: buf.length,
      kind,
      marker,
      ...extra,
    });
  }
  writeManifest(rel = 'manifest.json', extra: Record<string, unknown> = {}): void {
    const entries = [...this.entries].sort((a, b) => (a.path < b.path ? -1 : 1));
    const body =
      JSON.stringify(
        {
          marker: MARKER,
          generator: '@tahub/synthdata',
          generatorVersion: GENERATOR_VERSION,
          ...extra,
          files: entries,
        },
        null,
        2,
      ) + '\n';
    writeFileSync(join(this.root, rel), body);
  }
}

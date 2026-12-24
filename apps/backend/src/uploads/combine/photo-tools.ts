// The image tools of the photo combine (ADR-0011 round 2/3), always through spawnIsolated():
// `VipsCliTools` is the production path (libvips-tools + libheif in the image, ADR-0011; the
// round-3 fallback "vips CLI instead of a Node child"). `ImageMagickTools` is a local/CI stand-in
// for machines without libvips (refused in staging/production by config.ts): same contract,
// different decoder, so its output bytes (and SHA-256) differ from the image's.
import { fileURLToPath } from 'node:url';
import {
  failureKind,
  spawnIsolated,
  type ChildLimits,
} from '../../parsing/isolation/spawn-isolated.js';

const MIB = 1024 * 1024;
/** ADR-0011: prlimit --as=768M --cpu=20 --nofile=64 --fsize=64M for the decode. */
export const COMBINE_LIMITS: ChildLimits = {
  asBytes: 768 * MIB,
  cpuSeconds: 20,
  nofile: 64,
  fsizeBytes: 64 * MIB,
};
/** ADR-0011: header read in a child with a 5 s timeout. */
export const HEADER_TIMEOUT_MS = 5_000;
// A Node child reserves far more address space than it uses (R2-07), so the header child gets an
// RSS watchdog instead of `prlimit --as`; CPU, files and file size stay limited.
export const HEADER_LIMITS: ChildLimits = { cpuSeconds: 5, nofile: 32, fsizeBytes: MIB };
export const HEADER_RSS_BYTES = 128 * MIB;

/** header-child.ts next to this module (.ts when run from src in tests, .js in dist). */
const HEADER_CHILD = fileURLToPath(
  new URL(`./header-child${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url),
);

/** `node <args>` of the header child. */
export function headerArgs(file: string): string[] {
  return [HEADER_CHILD, file];
}

/** Width and height from the header only, in an isolated child; never decodes the image. */
export async function readHeader(
  dir: string,
  file: string,
): Promise<{ width: number; height: number }> {
  const r = await spawnIsolated(process.execPath, headerArgs(file), {
    dir,
    timeoutMs: HEADER_TIMEOUT_MS,
    limits: HEADER_LIMITS,
    rssLimitBytes: HEADER_RSS_BYTES,
    maxOutputBytes: 1024,
  });
  check(r);
  return parseDims(r.stdout.toString());
}

export type ToolFailure = 'limit' | 'unreadable';

export class PhotoToolError extends Error {
  constructor(readonly kind: ToolFailure) {
    super(`photo tool: ${kind}`);
    this.name = 'PhotoToolError';
  }
}

export interface ThumbnailOptions {
  /** Long side at most this many pixels (3,508 = A4 at 300 dpi). */
  longSide: number;
  quality: number;
}

export interface PhotoTools {
  readonly name: string;
  /** Width and height from the header only (no decode). */
  header(dir: string, file: string): Promise<{ width: number; height: number }>;
  /** Decode, apply EXIF orientation, strip metadata, shrink, write a JPEG. */
  thumbnail(
    dir: string,
    input: string,
    output: string,
    o: ThumbnailOptions,
    timeoutMs: number,
  ): Promise<void>;
}

function check(r: Awaited<ReturnType<typeof spawnIsolated>>): void {
  const k = failureKind(r);
  if (k === 'limit_time' || k === 'limit_memory') throw new PhotoToolError('limit');
  if (k === 'failed') throw new PhotoToolError('unreadable');
}

/** vips thumbnail applies EXIF orientation and shrinks on load; [strip] drops all metadata. */
export function vipsThumbnailArgs(input: string, output: string, o: ThumbnailOptions): string[] {
  return [
    'thumbnail',
    input,
    `${output}[Q=${o.quality},strip,optimize_coding]`,
    String(o.longSide),
    '--size',
    'down',
  ];
}

export class VipsCliTools implements PhotoTools {
  readonly name = 'vips';
  header(dir: string, file: string): Promise<{ width: number; height: number }> {
    return readHeader(dir, file);
  }
  async thumbnail(
    dir: string,
    input: string,
    output: string,
    o: ThumbnailOptions,
    timeoutMs: number,
  ): Promise<void> {
    const r = await spawnIsolated('vips', vipsThumbnailArgs(input, output, o), {
      dir,
      timeoutMs,
      limits: COMBINE_LIMITS,
    });
    check(r);
  }
}

export class ImageMagickTools implements PhotoTools {
  readonly name = 'imagemagick';
  header(dir: string, file: string): Promise<{ width: number; height: number }> {
    return readHeader(dir, file);
  }
  async thumbnail(
    dir: string,
    input: string,
    output: string,
    o: ThumbnailOptions,
    timeoutMs: number,
  ): Promise<void> {
    const r = await spawnIsolated(
      'convert',
      [
        '-limit',
        'memory',
        '512MiB',
        '-limit',
        'map',
        '512MiB',
        '-limit',
        'thread',
        '1',
        `${input}[0]`,
        '-auto-orient',
        '-strip',
        '-resize',
        `${o.longSide}x${o.longSide}>`,
        '-colorspace',
        'sRGB',
        '-quality',
        String(o.quality),
        '-define',
        'jpeg:dct-method=integer',
        `jpeg:${output}`,
      ],
      // ADR-0011 round 3 fallback: ImageMagick's pixel cache needs far more address space than
      // it keeps resident (a 40 MP PNG fails under --as=768M) and spills to a disk cache, so: RSS
      // watchdog instead of --as, and --fsize 512M (stand-in only; vips keeps the ADR values).
      {
        dir,
        timeoutMs,
        limits: { ...COMBINE_LIMITS, asBytes: undefined, fsizeBytes: 512 * MIB },
        rssLimitBytes: 768 * MIB,
      },
    );
    check(r);
  }
}

function parseDims(s: string): { width: number; height: number } {
  const m = /^(\d+)\s+(\d+)$/.exec(s.trim());
  if (!m) throw new PhotoToolError('unreadable');
  return { width: Number(m[1]), height: Number(m[2]) };
}

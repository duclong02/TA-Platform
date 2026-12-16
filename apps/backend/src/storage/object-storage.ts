// ObjectStorage (T-033, ADR-0005, ADR-0010): the only way the backend touches file bytes. R2 in
// staging/production (r2-storage.ts), a local stand-in elsewhere (local-storage.ts). Both enforce
// the same key, size and expiry rules, which live here.

/** 10 MiB per uploaded file or photo (BE-030, NFR-006, ADR-0010). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Presigned URLs live at most 7 days on R2 and S3 (ADR-0005 "Facts checked"). */
export const MAX_PRESIGN_TTL_S = 7 * 24 * 3600;
/** Largest object the backend reads whole into memory (a combined photo PDF may exceed 10 MiB). */
export const MAX_READ_BYTES = 64 * 1024 * 1024;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const EXT = '(?:pdf|doc|docx|jpg|png|heic)';
/**
 * Every key the backend may use. Keys are generated, never built from a file name (ADR-0010), so a
 * path-traversal or odd character in a user's file name can never reach storage or the disk.
 *   incoming/<uploadId>/<index>          bytes as uploaded (index 0..49)
 *   cv/<sha256>.<ext>                    the CV file (BE-030)
 *   cv/<sha256>.rendition.pdf            PDF rendition of a DOC/DOCX (preview, BE-034)
 */
const KEY = new RegExp(
  `^(?:incoming/${UUID}/(?:[0-9]|[1-4][0-9])|cv/[0-9a-f]{64}\\.(?:${EXT}|rendition\\.pdf))$`,
);

export function isValidKey(key: string): boolean {
  return KEY.test(key);
}

export class StorageKeyError extends Error {
  constructor() {
    super('invalid storage key');
    this.name = 'StorageKeyError';
  }
}

export function assertKey(key: string): string {
  if (!isValidKey(key)) throw new StorageKeyError();
  return key;
}

export function incomingKey(uploadId: string, index: number): string {
  return assertKey(`incoming/${uploadId.toLowerCase()}/${index}`);
}

export type CvExtension = 'pdf' | 'doc' | 'docx' | 'jpg' | 'png' | 'heic';

export function cvKey(sha256: string, ext: CvExtension): string {
  return assertKey(`cv/${sha256}.${ext}`);
}

export function renditionKey(sha256: string): string {
  return assertKey(`cv/${sha256}.rendition.pdf`);
}

export const INCOMING_PREFIX = 'incoming/';

export interface PresignPutInput {
  contentType: string;
  /** Exactly the declared size; signed, so the browser's Content-Length must equal it. */
  contentLength: number;
  ttlS: number;
}

export interface PresignedPut {
  url: string;
  /** Headers the client must send exactly as given (signed). */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface PresignGetInput {
  ttlS: number;
  /** Shown inline in the browser (ADR-0010 downloads). */
  contentType?: string;
}

export interface PresignedGet {
  url: string;
  expiresAt: Date;
}

export interface ObjectHead {
  size: number;
  contentType: string | undefined;
  lastModified: Date;
}

export interface ListedObject {
  key: string;
  size: number;
  lastModified: Date;
}

export class StorageError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number | undefined,
    readonly code: string | undefined,
  ) {
    super(`storage ${operation} failed${status ? ` (${status}${code ? ` ${code}` : ''})` : ''}`);
    this.name = 'StorageError';
  }
}

export class StorageRuleError extends Error {
  constructor(rule: string) {
    super(`storage rule: ${rule}`);
    this.name = 'StorageRuleError';
  }
}

/** The rules both adapters apply before signing. */
export function checkPut(key: string, p: PresignPutInput): void {
  assertKey(key);
  if (!key.startsWith(INCOMING_PREFIX)) throw new StorageRuleError('uploads go to incoming/ only');
  if (
    !Number.isSafeInteger(p.contentLength) ||
    p.contentLength < 1 ||
    p.contentLength > MAX_UPLOAD_BYTES
  )
    throw new StorageRuleError('content length must be 1..10 MiB');
  if (!/^[a-z]+\/[a-z0-9.+-]+$/i.test(p.contentType)) throw new StorageRuleError('content type');
  checkTtl(p.ttlS);
}

export function checkTtl(ttlS: number): void {
  if (!Number.isSafeInteger(ttlS) || ttlS < 1 || ttlS > MAX_PRESIGN_TTL_S)
    throw new StorageRuleError('expiry must be 1 s..7 days');
}

/**
 * Object storage of one bucket (the environment's CV bucket, ADR-0005). Every method validates
 * the key first. `delete` is idempotent; `head` returns null for a missing object.
 */
export abstract class ObjectStorage {
  abstract readonly kind: 'r2' | 'local';
  abstract presignPut(key: string, p: PresignPutInput): PresignedPut;
  abstract presignGet(key: string, p: PresignGetInput): PresignedGet;
  abstract head(key: string): Promise<ObjectHead | null>;
  /** Bytes `start..end` inclusive (fewer when the object is shorter). */
  abstract getRange(key: string, start: number, end: number): Promise<Buffer>;
  /** The whole object; refuses objects over MAX_READ_BYTES. */
  abstract get(key: string): Promise<Buffer>;
  abstract put(key: string, body: Buffer, contentType: string): Promise<void>;
  abstract copy(from: string, to: string): Promise<void>;
  abstract delete(key: string): Promise<void>;
  /** Every object under the prefix (all pages). */
  abstract list(prefix: string): Promise<ListedObject[]>;
}

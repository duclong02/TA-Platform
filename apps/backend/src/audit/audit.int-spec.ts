// T-017 integration (real Postgres): AuditService writes append-only entries; no route can
// mutate audit_log (BE-040 AC1, TC-094; TC-095 for the events of this slice is in users.int-spec).
// Synthetic data only.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { runWithRequestId } from '../common/http/request-context.js';
import { OPERATIONS } from '../common/contract.generated.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { boot, type Booted } from '../testing/boot.js';
import { AuditMetaError, AuditService } from './audit.service.js';

const url = process.env.INT_DATABASE_URL as string;
let b: Booted;
let audit: AuditService;
let db: Database;
let pgc: pg.Client;

beforeAll(async () => {
  b = await boot({ secrets: { databaseUrl: url } });
  audit = b.app.get(AuditService);
  db = b.app.get<Database>(DATABASE);
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
});
afterAll(async () => {
  await pgc.end();
  await b.close();
});

const rowsFor = async (entityId: string) =>
  (await pgc.query(`SELECT * FROM audit_log WHERE entity_id = $1 ORDER BY id`, [entityId])).rows;

async function sqlState(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    const err = e as {
      code?: string;
      cause?: { code?: string };
      meta?: { code?: string; driverAdapterError?: { cause?: { originalCode?: string } } };
    };
    return (
      err.meta?.driverAdapterError?.cause?.originalCode ??
      err.cause?.code ??
      err.meta?.code ??
      err.code
    );
  }
}

describe('AuditService.record (T-017)', () => {
  it('appends one entry with actor, subject, meta, time and the request id', async () => {
    const actor = randomUUID();
    const subject = randomUUID();
    const rid = randomUUID();
    await runWithRequestId(rid, () =>
      audit.record({
        action: 'user.update',
        actorId: actor,
        subjectType: 'user',
        subjectId: subject,
        meta: { fields: ['role', 'status'], role: 'RECRUITER', status: 'deactivated', version: 3 },
      }),
    );
    const rows = await rowsFor(subject);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'user.update',
      actor_id: actor,
      entity_type: 'user',
      entity_id: subject,
      request_id: rid,
      details: { fields: ['role', 'status'], role: 'RECRUITER', status: 'deactivated', version: 3 },
    });
    expect(Date.now() - new Date(rows[0].occurred_at).getTime()).toBeLessThan(60_000);
  });

  it('a system action has no actor; outside a request there is no request id', async () => {
    const subject = randomUUID();
    await audit.record({
      action: 'user.bootstrap_admin',
      actorId: null,
      subjectType: 'user',
      subjectId: subject,
    });
    expect(await rowsFor(subject)).toEqual([
      expect.objectContaining({ actor_id: null, request_id: null, details: null }),
    ]);
  });

  it('inside a transaction the entry rolls back with the change it records', async () => {
    const subject = randomUUID();
    await expect(
      db.$transaction(async (tx) => {
        await audit.record(
          { action: 'user.invite', actorId: randomUUID(), subjectType: 'user', subjectId: subject },
          tx,
        );
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await rowsFor(subject)).toHaveLength(0);
    await db.$transaction(async (tx) =>
      audit.record(
        { action: 'user.invite', actorId: randomUUID(), subjectType: 'user', subjectId: subject },
        tx,
      ),
    );
    expect(await rowsFor(subject)).toHaveLength(1);
  });

  it.each([
    ['an email', { to: 'dung.test@example.test' }],
    ['a phone', { phone2: '0900001234' }],
    ['a phone with separators', { x: '+84-900-001-234' }],
    ['free text', { note: 'Nguyễn Văn A' }],
    ['a nested object', { old: { displayName: 'A' } } as never],
    ['a bad key', { 'display name': 'x' }],
  ])('refuses meta with %s and writes nothing', async (_label, meta) => {
    const subject = randomUUID();
    await expect(
      audit.record({
        action: 'user.update',
        actorId: randomUUID(),
        subjectType: 'user',
        subjectId: subject,
        meta,
      }),
    ).rejects.toBeInstanceOf(AuditMetaError);
    expect(await rowsFor(subject)).toHaveLength(0);
  });

  it('refuses unknown actions, non-UUID ids and a subject id without a type', async () => {
    await expect(audit.record({ action: 'user.drop' as never, actorId: null })).rejects.toThrow(
      /unknown audit action/,
    );
    await expect(
      audit.record({ action: 'user.invite', actorId: 'a@example.test' }),
    ).rejects.toThrow(/UUID/);
    await expect(
      audit.record({ action: 'user.invite', actorId: null, subjectId: randomUUID() }),
    ).rejects.toThrow(/together/);
  });
});

describe('audit_log is append-only (BE-040 AC1, TC-094)', () => {
  let id: bigint;
  beforeAll(async () => {
    const subject = randomUUID();
    await audit.record({
      action: 'auth.sign_in',
      actorId: subject,
      subjectType: 'user',
      subjectId: subject,
    });
    id = (await db.auditLog.findFirstOrThrow({ where: { entityId: subject } })).id;
  });

  it('the app database client cannot update, delete or truncate entries (trigger, SQLSTATE 42501)', async () => {
    expect(await sqlState(db.auditLog.update({ where: { id }, data: { action: 'x' } }))).toBe(
      '42501',
    );
    expect(await sqlState(db.auditLog.delete({ where: { id } }))).toBe('42501');
    expect(await sqlState(db.auditLog.deleteMany({}))).toBe('42501');
    expect(await sqlState(db.$executeRawUnsafe('TRUNCATE audit_log'))).toBe('42501');
    expect(await db.auditLog.findUnique({ where: { id } })).not.toBeNull();
  });

  it('no API operation reads, edits or deletes audit entries (contract and mounted routes)', () => {
    for (const [opId, op] of Object.entries(OPERATIONS)) {
      expect([opId, /audit/i.test(op.path) || /audit/i.test(opId)]).toEqual([opId, false]);
    }
    // tests run with cwd = apps/backend
    const contract = readFileSync(join(process.cwd(), '../../contracts/openapi.yaml'), 'utf8');
    expect(contract).not.toMatch(/^\s{2}\/[^\n]*audit/im);
    const router = (
      b.app.getHttpAdapter().getInstance() as { router?: { stack: { route?: { path: string } }[] } }
    ).router;
    const paths = (router?.stack ?? []).flatMap((l) => (l.route ? [l.route.path] : []));
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((p) => /audit/i.test(p))).toEqual([]);
  });
});

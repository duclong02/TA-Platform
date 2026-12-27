// T-010, CTO decision #39 (real Postgres): database sessions run in UTC whatever the server says.
// @prisma/adapter-pg sends a DateTime without an offset and reads a timestamptz by replacing its
// offset with +00:00, so in another zone every stored instant is off by that offset. A Prisma-only
// round trip hides this (the two shifts cancel): each case also reads or writes through SQL.
// Two independent guards are tested: the role default of migration 0011, and the pool option.
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { createDatabase, type Database } from './database.module.js';

const ZONE = 'Asia/Ho_Chi_Minh';
const WRITTEN = new Date('2026-03-01T20:15:30.123Z'); // already the next day in ZONE
const rolesAvailable = process.env.INT_RUNTIME_ROLES === 'true' || process.env.CI === 'true';

const base = new URL(process.env.INT_DATABASE_URL as string);
const database = `${base.pathname.slice(1)}_tz`;

function urlFor(user?: { name: string; password: string }): string {
  const url = new URL(base);
  url.pathname = `/${database}`;
  if (user) {
    url.username = user.name;
    url.password = user.password;
  }
  return url.toString();
}

async function withClient<T>(url: string, work: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await work(c);
  } finally {
    await c.end();
  }
}

const zoneOf = async (db: Database) =>
  (await db.$queryRaw<{ zone: string }[]>`SELECT current_setting('TimeZone') AS zone`)[0]?.zone;

/** Prisma writes and SQL reads, then SQL writes and Prisma reads: all four must be `WRITTEN`. */
async function roundTrips(db: Database) {
  const user = await db.user.create({
    data: {
      email: `tz-${randomUUID()}@example.test`,
      displayName: 'Synthetic',
      role: 'RECRUITER',
      createdAt: WRITTEN,
    },
  });
  const [stored] = await db.$queryRaw<{ ms: number }[]>`
    SELECT (extract(epoch FROM created_at) * 1000)::float8 AS ms FROM users WHERE id = ${user.id}::uuid`;
  const readBack = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  await db.$executeRawUnsafe(
    `UPDATE users SET last_sign_in_at = '${WRITTEN.toISOString()}'::timestamptz WHERE id = '${user.id}'`,
  );
  const fromSql = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  return {
    storedByPrisma: new Date(Math.round(stored?.ms ?? 0)).toISOString(),
    readByPrisma: readBack.createdAt.toISOString(),
    storedBySqlReadByPrisma: fromSql.lastSignInAt?.toISOString(),
  };
}

const EXACT = {
  storedByPrisma: WRITTEN.toISOString(),
  readByPrisma: WRITTEN.toISOString(),
  storedBySqlReadByPrisma: WRITTEN.toISOString(),
};

describe(`sessions on a database whose default zone is ${ZONE}`, () => {
  beforeAll(async () => {
    await withClient(base.toString(), (c) => c.query(`CREATE DATABASE "${database}"`));
    const migrations = join(process.cwd(), 'prisma', 'migrations');
    await withClient(urlFor(), async (c) => {
      for (const name of readdirSync(migrations).sort()) {
        if (name.endsWith('.toml')) continue;
        await c.query(readFileSync(join(migrations, name, 'migration.sql'), 'utf8'));
      }
      // Undo the database default of 0011: the server side now says ZONE.
      await c.query(`ALTER DATABASE "${database}" SET timezone TO '${ZONE}'`);
    });
  });

  afterAll(async () => {
    await withClient(base.toString(), (c) =>
      c.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`),
    );
  });

  it('a plain session of the owner is really in that zone (the premise of the other cases)', async () => {
    const r = await withClient(urlFor(), (c) => c.query('SHOW timezone'));
    expect(r.rows[0].TimeZone).toBe(ZONE);
  });

  it('the application pool asks for UTC itself, for a login without a role default', async () => {
    const db = createDatabase(urlFor(), 'tahub-int-tz');
    try {
      expect(await zoneOf(db)).toBe('UTC');
      expect(await roundTrips(db)).toEqual(EXACT);
    } finally {
      await db.$disconnect();
    }
  });

  (rolesAvailable ? describe : describe.skip)('logged in as tahub_app (migration 0011)', () => {
    const login = { name: 'tahub_app', password: randomBytes(24).toString('hex') };
    let couldLogIn = false;

    beforeAll(async () => {
      await withClient(base.toString(), async (c) => {
        const r = await c.query(`SELECT rolcanlogin FROM pg_roles WHERE rolname = 'tahub_app'`);
        couldLogIn = r.rows[0].rolcanlogin as boolean;
        await c.query(`ALTER ROLE tahub_app LOGIN PASSWORD '${login.password}'`);
      });
    });
    afterAll(async () => {
      if (!couldLogIn)
        await withClient(base.toString(), (c) =>
          c.query('ALTER ROLE tahub_app NOLOGIN PASSWORD NULL'),
        );
    });

    it('the role default alone gives UTC: no pool option, Prisma round trips exactly', async () => {
      const db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: urlFor(login) }),
      });
      try {
        expect(await zoneOf(db)).toBe('UTC');
        expect(await roundTrips(db)).toEqual(EXACT);
      } finally {
        await db.$disconnect();
      }
    });

    it('the application pool round trips exactly as tahub_app', async () => {
      const db = createDatabase(urlFor(login), 'tahub-int-tz');
      try {
        expect(await zoneOf(db)).toBe('UTC');
        expect(await roundTrips(db)).toEqual(EXACT);
      } finally {
        await db.$disconnect();
      }
    });

    it('R1-08: the restore check fails without the database default and passes after 0011 again', async () => {
      const root = join(process.cwd(), '..', '..');
      const check = readFileSync(join(root, 'infra', 'neon', 'check-timezone.sql'), 'utf8');
      const migration = readFileSync(
        join(process.cwd(), 'prisma', 'migrations', '0011_utc_sessions', 'migration.sql'),
        'utf8',
      );
      await withClient(urlFor(), async (c) => {
        await expect(c.query(check)).rejects.toThrow(/time zone check failed: database/);
        await c.query('BEGIN');
        try {
          await c.query(migration);
          await expect(c.query(check)).resolves.toBeDefined();
          await c.query('ALTER ROLE tahub_app RESET timezone');
          await expect(c.query(check)).rejects.toThrow(/time zone check failed: a runtime role/);
        } finally {
          await c.query('ROLLBACK');
        }
      });
    });

    it('the other runtime roles of 0010 carry the same default', async () => {
      const r = await withClient(base.toString(), (c) =>
        c.query(
          `SELECT rolname FROM pg_roles
            WHERE rolname LIKE 'tahub\\_%' AND 'TimeZone=UTC' = ANY (rolconfig) ORDER BY 1`,
        ),
      );
      expect(r.rows.map((x) => x.rolname)).toEqual(['tahub_app', 'tahub_backup', 'tahub_ops_ro']);
    });
  });
});

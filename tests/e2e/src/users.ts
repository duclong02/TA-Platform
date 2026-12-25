// Synthetic users of the E2E run (T-013), all from @tahub/synthdata and all `@example.test`.
//   BOOTSTRAP_ADMIN  the first Admin, created by the backend from ADMIN_BOOTSTRAP_EMAIL at start
//                    (BE-001, T-014). It stays the ONLY active Admin for the whole run: specs may
//                    invite Admins, but never sign one in, so the LAST_ADMIN check (BE-001 AC4)
//                    gives the same answer in every project, in parallel.
//   uniqueUser()     a user for one test: `<prefix>-<project>-<attempt id>@example.test`, so the three
//                    projects and repeated runs never share a user (or a mailbox).
import { makeUsers, type SynthUser } from '@tahub/synthdata';
import { attemptId } from './attempt.ts';
import { SYNTH_SEED } from './env.ts';
import type { NewUser, Role } from './api.ts';

const synthUsers = makeUsers(SYNTH_SEED);

function first(role: SynthUser['role']): SynthUser {
  const u = synthUsers.find((x) => x.role === role && x.status === 'active');
  if (!u) throw new Error(`synthdata has no active ${role}`);
  return u;
}

export const BOOTSTRAP_ADMIN: { email: string; displayName: string } = {
  email: first('admin').email,
  displayName: first('admin').displayName,
};

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function uniqueUser(prefix: string, project: string, role: Role = 'RECRUITER'): NewUser {
  const base = first(role === 'ADMIN' ? 'admin' : 'recruiter');
  return {
    email: `${slug(prefix)}-${slug(project)}-${attemptId()}@example.test`,
    displayName: `${base.displayName} ${prefix}`,
    role,
  };
}

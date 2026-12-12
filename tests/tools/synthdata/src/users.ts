import { Rng } from './rng.ts';
import { MARKER } from './constants.ts';

export interface SynthUser {
  id: string;
  email: string;
  displayName: string;
  role: 'admin' | 'recruiter';
  status: 'active' | 'invited' | 'deactivated';
  marker: string;
}

export function makeUsers(seed: number): SynthUser[] {
  const spec: Array<[string, SynthUser['role'], SynthUser['status'], string]> = [
    ['admin', 'admin', 'active', 'Quản trị Mẫu'],
    ['admin2', 'admin', 'active', 'Admin Example'],
    ['recruiter1', 'recruiter', 'active', 'Tuyển dụng Một'],
    ['recruiter2', 'recruiter', 'active', 'Đặng Tuyển Hai'],
    ['invited1', 'recruiter', 'invited', 'Mời Thử'],
    ['deactivated1', 'recruiter', 'deactivated', 'Ngưng Hoạt Động'],
  ];
  return spec.map(([local, role, status, displayName], i) => ({
    id: Rng.for(seed, 'user', i).uuid(),
    email: `${local}@example.test`,
    displayName,
    role,
    status,
    marker: MARKER,
  }));
}

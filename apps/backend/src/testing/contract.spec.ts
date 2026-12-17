// The response validator used by the backend integration tests really checks inline allOf
// schemas with nested $refs (listPositions, listUsers), and can check one operation many times.
import { createResponseValidator } from './contract.js';

const v = createResponseValidator();
const position = {
  id: '7e1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a01',
  levelCode: 'QL',
  departmentCode: null,
  title: 'QL KHO',
  version: 1,
};
const page = { page: 1, pageSize: 200, total: 1, items: [position], levels: [], departments: [] };

describe('createResponseValidator', () => {
  it('accepts a valid listPositions page, twice', () => {
    expect(v.validateResponse('listPositions', 200, page).errors).toEqual([]);
    expect(v.validateResponse('listPositions', 200, page).valid).toBe(true);
  });

  it('rejects a page without levels, a bad item and a missing PageMeta field', () => {
    const noLevels: Partial<typeof page> = { ...page };
    delete noLevels.levels;
    expect(v.validateResponse('listPositions', 200, noLevels).valid).toBe(false);
    expect(
      v.validateResponse('listPositions', 200, { ...page, items: [{ ...position, version: 'x' }] })
        .valid,
    ).toBe(false);
    const noTotal: Partial<typeof page> = { ...page };
    delete noTotal.total;
    expect(v.validateResponse('listPositions', 200, noTotal).valid).toBe(false);
  });

  it('still validates $ref responses (upsertPosition 201) and component schemas', () => {
    expect(v.validateResponse('upsertPosition', 201, position).valid).toBe(true);
    expect(v.validateResponse('upsertPosition', 201, { ...position, title: 1 }).valid).toBe(false);
    expect(v.schema('Position')(position)).toBe(true);
  });

  it('validates a Talent (allOf over TalentFields) and still checks its fields', () => {
    const talent = {
      id: position.id,
      version: 1,
      fullName: 'Nguyễn Văn A',
      owner: { id: position.id, displayName: 'Người Thử' },
      reviewStatus: 'checked',
      consentStatus: 'given',
      consents: [],
      applications: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    expect(v.validateResponse('getTalent', 200, talent).errors).toEqual([]);
    expect(v.validateResponse('getTalent', 200, { ...talent, gender: 'other' }).valid).toBe(false);
    expect(v.validateResponse('getTalent', 200, { ...talent, fullName: '' }).valid).toBe(false);
    // 1.0.1: strict over the whole allOf, so an unknown property is still caught.
    expect(v.validateResponse('getTalent', 200, { ...talent, hobby: 'x' }).valid).toBe(false);
  });
});

// Public API of @tahub/synthdata for other test packages (T-011 E2E uses the seeded users).
export { makeUsers, type SynthUser } from './users.ts';
export { MARKER } from './constants.ts';
export {
  makeE2eTalents,
  searchKey,
  SEARCH_QUERIES,
  type E2eTalent,
  type E2eTalentInput,
  type E2eTalentSet,
} from './e2e-talents.ts';
export {
  exeAsPdf,
  oversizedPdf,
  pageJpegs,
  simpleCvPdf,
  simpleCvPhotos,
  uniquePdf,
  uniquePhone,
  zipFile,
  type SimpleCv,
} from './e2e-files.ts';

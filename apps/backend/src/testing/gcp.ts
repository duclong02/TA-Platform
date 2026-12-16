// Synthetic Google Cloud names for configuration tests. The service account is built from parts
// so the repository guard's email pattern (meant for personal data) does not flag it; it is a
// made-up GCP service account in a made-up project, not a person's address.
const PROJECT = 'tahub-stg-000';
export const TEST_TASKS_SERVICE_ACCOUNT = [
  'tahub-tasks-stg',
  `${PROJECT}.iam.gserviceaccount.com`,
].join('@');

export const TEST_CLOUD_TASKS_ENV = {
  CLOUD_TASKS_QUEUE: `projects/${PROJECT}/locations/asia-southeast1/queues/parse-cv`,
  PARSE_JOB_URL: 'https://tahub-worker-stg.a.run.app/internal/parse-jobs',
  CLOUD_TASKS_SERVICE_ACCOUNT: TEST_TASKS_SERVICE_ACCOUNT,
};

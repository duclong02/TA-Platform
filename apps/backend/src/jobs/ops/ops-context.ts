// What `tahub-ops` and `tahub-ops-refresh` start with (T-070): settings, the mounted `ops` secret,
// the clock, the ops bucket, mail and the outside APIs. Nothing is opened or called yet.
import { SystemClock, TestClock } from '../../clock/clock.js';
import { JsonLogger } from '../../common/logging/json-logger.js';
import { loadSecrets } from '../../config/secrets.js';
import { checkOpsSecrets, loadOpsConfig } from '../job-config.js';
import { emailSender } from '../job-context.js';
import { CloudMonitoring } from './cloud-monitoring.js';
import { workersRequests } from './cloudflare.js';
import { readNeonUsage } from './neon.js';
import type { OpsMode } from './mode.js';
import { openOpsDatabase } from './ops-database.js';
import { LocalOpsStore, R2OpsStore } from './ops-store.js';
import type { OpsContext } from './run-ops.js';

export function createOpsContext(mode: OpsMode, env = process.env): OpsContext {
  const config = loadOpsConfig(env);
  const secrets = loadSecrets(config.secretsFile);
  checkOpsSecrets(config, secrets, mode);
  const { cloudflareApiToken } = secrets;
  const { cloudflareAccountId } = config;
  return {
    config,
    clock: config.testNow ? new TestClock(config.testNow) : new SystemClock(),
    log: new JsonLogger(config.logLevel),
    store:
      config.storageAdapter === 'local'
        ? new LocalOpsStore(config.storageLocalDir, config.opsBucket)
        : new R2OpsStore({
            endpoint: config.storageEndpoint,
            bucket: config.opsBucket,
            credentials: {
              accessKeyId: secrets.r2AccessKeyId as string,
              secretAccessKey: secrets.r2SecretAccessKey as string,
            },
          }),
    email: emailSender(config, secrets),
    monitoring: new CloudMonitoring({
      fetch,
      metadataBaseUrl: config.metadataBaseUrl,
      baseUrl: config.monitoringApiBaseUrl,
      projectId: config.gcpProjectId,
    }),
    readNeon: () =>
      readNeonUsage({
        fetch,
        baseUrl: config.neonApiBaseUrl,
        projectId: config.neonProjectId,
        apiKey: secrets.neonApiKey,
      }),
    workersRequests:
      cloudflareApiToken === undefined || cloudflareAccountId === undefined
        ? undefined
        : (from, to) =>
            workersRequests({
              fetch,
              baseUrl: config.cloudflareApiBaseUrl,
              accountId: cloudflareAccountId,
              token: cloudflareApiToken,
              from,
              to,
            }),
    openDatabase: () => openOpsDatabase(secrets.databaseUrl as string),
  };
}

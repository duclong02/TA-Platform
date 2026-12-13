import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { AppConfig } from '../config/config.js';
import { checkSecretsFor, type AppSecrets } from '../config/secrets.js';
import { CaptureEmailSender } from './capture-email-sender.js';
import { EmailSender } from './email-sender.js';
import { EmailService } from './email.service.js';
import { ResendEmailSender } from './resend-email-sender.js';

export function createEmailSender(config: AppConfig, secrets: AppSecrets): EmailSender {
  if (config.emailAdapter === 'capture') {
    return new CaptureEmailSender({
      from: config.emailFrom,
      ...(config.captureSmtpUrl === undefined ? {} : { smtpUrl: config.captureSmtpUrl }),
      ...(config.emailCaptureDir === undefined ? {} : { dir: config.emailCaptureDir }),
    });
  }
  checkSecretsFor(config, secrets);
  return new ResendEmailSender({
    baseUrl: config.resendBaseUrl,
    apiKey: secrets.resendApiKey as string,
    from: config.emailFrom,
  });
}

@Global()
@Module({})
export class EmailModule {
  static forRoot(config: AppConfig, secrets: AppSecrets): DynamicModule {
    return {
      module: EmailModule,
      providers: [
        { provide: EmailSender, useFactory: () => createEmailSender(config, secrets) },
        EmailService,
      ],
      exports: [EmailSender, EmailService],
    };
  }
}

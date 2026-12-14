import { Module, type DynamicModule } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { SessionService } from './sessions.js';

/** T-015 sign-in operations. Uses the users module's link issuer and ops-refresh trigger. */
@Module({})
export class AuthModule {
  static forRoot(users: DynamicModule): DynamicModule {
    return {
      module: AuthModule,
      imports: [users],
      controllers: [AuthController],
      providers: [AuthService, SessionService],
    };
  }
}

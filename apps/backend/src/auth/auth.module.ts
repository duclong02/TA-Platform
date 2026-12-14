import { Module, type DynamicModule } from '@nestjs/common';
import { MeController } from '../users/me.controller.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { SessionService } from './sessions.js';

/** T-015 sign-in operations and the signed-in user's own preferences (T-020). Uses the users module's link issuer and ops-refresh trigger. */
@Module({})
export class AuthModule {
  static forRoot(users: DynamicModule): DynamicModule {
    return {
      module: AuthModule,
      imports: [users],
      controllers: [AuthController, MeController],
      providers: [AuthService, SessionService],
    };
  }
}

import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard, RolesGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import type { AppConfig } from './config.js';
import { DbModule } from './db.module.js';
import { DepartmentsController } from './departments/departments.controller.js';
import { HealthController } from './health.controller.js';
import { CONFIG } from './tokens.js';

@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        // Stocare în memorie: suficient pentru un singur server (pilot).
        // Cu mai multe servere, limitele trebuie mutate într-o stocare comună (ex. Redis).
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: config.loginRateLimitPerMinute }]),
        DbModule,
      ],
      controllers: [HealthController, AuthController, DepartmentsController],
      providers: [
        { provide: CONFIG, useValue: config },
        AuthService,
        // Ordinea contează: întâi cine ești (AuthGuard), apoi ce ai voie (RolesGuard).
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
      exports: [CONFIG],
    };
  }
}

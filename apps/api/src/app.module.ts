import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AdminConfigController } from './admin/admin-config.controller.js';
import { AdminUsersController } from './admin/admin-users.controller.js';
import { BrandingController } from './admin/branding.controller.js';
import { RegistryController } from './admin/registry.controller.js';
import { PrivacyController } from './privacy/privacy.controller.js';
import { PrivacyService } from './privacy/privacy.service.js';
import { PlatformController } from './platform/platform.controller.js';
import { OnboardingController } from './platform/onboarding.controller.js';
import { PlatformDashboardController } from './platform/dashboard.controller.js';
import { PlatformSearchController } from './platform/search.controller.js';
import { PlatformStatsService } from './platform/platform-stats.service.js';
import { PulseService } from './platform/pulse.service.js';
import { WeeklyReportService } from './platform/weekly-report.service.js';
import { SystemHealthService } from './platform/system-health.service.js';
import { ErrorCounterInterceptor } from './platform/error-counter.interceptor.js';
import { SupportController } from './platform/support.controller.js';
import { PlatformAuditExportController } from './platform/audit-export.controller.js';
import {
  DemoRequestsPlatformController,
  DemoRequestsPublicController,
} from './platform/demo-requests.controller.js';
import { DemoRequestsService } from './platform/demo-requests.service.js';
import { DashboardController } from './admin/dashboard.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { InvitationsController } from './auth/invitations.controller.js';
import { PasswordController } from './auth/password.controller.js';
import { AccountController } from './auth/account.controller.js';
import { AuthGuard, RolesGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import type { AppConfig } from './config.js';
import { DbModule } from './db.module.js';
import { DepartmentsController } from './departments/departments.controller.js';
import { FieldController } from './field/field.controller.js';
import { HealthController } from './health.controller.js';
import { MemoryMailer, SmtpMailer } from './mail/mailer.js';
import { DeadlinesService } from './jobs/deadlines.service.js';
import { JobsService } from './jobs/jobs.service.js';
import { Notifier } from './mail/notifier.js';
import { AltchaGuard } from './public/altcha.js';
import { CitizenAuthService } from './citizen/citizen-auth.service.js';
import { CitizenController } from './citizen/citizen.controller.js';
import { AppointmentsAdminController } from './appointments/appointments-admin.controller.js';
import { CitizenHistoryService } from './citizen/citizen-history.service.js';
import { CitizenGuard } from './citizen/citizen.guard.js';
import { AntiSpamService } from './public/antispam.service.js';
import { PublicController, PublicMiscController } from './public/public.controller.js';
import { PublicMapService } from './public/public-map.service.js';
import { SupportService } from './public/support.service.js';
import { ConfirmationService } from './public/confirmation.service.js';
import { FeatureGuard } from './features/feature.guard.js';
import { RecentAuthGuard } from './auth/recent-auth.guard.js';
import { PasskeysService } from './auth/passkeys.service.js';
import { SecurityAlerts } from './auth/security-alerts.service.js';
import { FeaturesService } from './features/features.service.js';
import { MyReportsService } from './public/my-reports.service.js';
import { TrackingService } from './public/tracking.service.js';
import { PublicService } from './public/public.service.js';
import { AppointmentsPublicController } from './appointments/appointments-public.controller.js';
import { AppointmentsPublicService } from './appointments/appointments-public.service.js';
import { AppointmentMailer } from './appointments/appointment-mailer.js';
import { AppointmentJobsService } from './appointments/appointment-jobs.service.js';
import { AppointmentWaitlistService } from './appointments/appointment-waitlist.js';
import { AppointmentsStaffController } from './appointments/appointments-staff.controller.js';
import { MapItemsStaffController } from './city-map/map-items-staff.controller.js';
import { CityMapPublicController } from './city-map/city-map-public.controller.js';
import { CitySubscriptionsService } from './city-map/city-subscriptions.js';
import { CitizenUpdatesService } from './reports/citizen-updates.service.js';
import { ReportsController } from './reports/reports.controller.js';
import { StaffIntakeController } from './reports/staff-intake.controller.js';
import { StaffController } from './staff/staff.controller.js';
import { LocalDiskStorage } from './storage/storage.js';
import { ALTCHA, CONFIG, MAILER, STORAGE } from './tokens.js';

@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        // Stocare în memorie: suficient pentru un singur server (pilot).
        // Cu mai multe servere, limitele trebuie mutate într-o stocare comună (ex. Redis).
        // Limite separate: „auth” pentru login și 2FA, „reports” pentru sesizările trimise de cetățeni.
        ThrottlerModule.forRoot([
          { name: 'auth', ttl: 60_000, limit: config.loginRateLimitPerMinute },
          { name: 'reports', ttl: 3_600_000, limit: config.reportRateLimitPerHour },
          // Coduri pe email și linkuri de urmărire cerute de pe aceeași adresă IP, pe oră.
          { name: 'verify', ttl: 3_600_000, limit: config.verifyRateLimitPerHour },
        ]),
        DbModule,
      ],
      controllers: [
        HealthController,
        AuthController,
        DepartmentsController,
        PublicController,
        PublicMiscController,
        AppointmentsPublicController,
        CityMapPublicController,
        AppointmentsStaffController,
        MapItemsStaffController,
        ReportsController,
        StaffIntakeController,
        StaffController,
        FieldController,
        AdminUsersController,
        AdminConfigController,
        DashboardController,
        BrandingController,
        RegistryController,
        PrivacyController,
        PlatformController,
        OnboardingController,
        PlatformDashboardController,
        PlatformSearchController,
        SupportController,
        PlatformAuditExportController,
        DemoRequestsPublicController,
        DemoRequestsPlatformController,
        InvitationsController,
        PasswordController,
        AccountController,
        CitizenController,
        AppointmentsAdminController,
      ],
      providers: [
        PrivacyService,
        CitizenAuthService,
        CitizenHistoryService,
        CitizenGuard,
        { provide: CONFIG, useValue: config },
        { provide: STORAGE, useValue: new LocalDiskStorage(config.storageDir) },
        {
          provide: MAILER,
          useValue: config.mail.mode === 'memory' ? new MemoryMailer() : new SmtpMailer(config),
        },
        { provide: ALTCHA, useValue: new AltchaGuard(config) },
        Notifier,
        CitizenUpdatesService,
        DeadlinesService,
        JobsService,
        AuthService,
        PublicService,
        AppointmentsPublicService,
        AppointmentMailer,
        AppointmentJobsService,
        AppointmentWaitlistService,
        CitySubscriptionsService,
        AntiSpamService,
        TrackingService,
        MyReportsService,
        FeaturesService,
        PasskeysService,
        SecurityAlerts,
        PlatformStatsService,
        PulseService,
        WeeklyReportService,
        SystemHealthService,
        { provide: APP_INTERCEPTOR, useClass: ErrorCounterInterceptor },
        ConfirmationService,
        SupportService,
        DemoRequestsService,
        PublicMapService,
        // Ordinea contează: întâi cine ești (AuthGuard), apoi ce ai voie (RolesGuard).
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        // După autentificare și roluri: funcțiile oprite de platformă pentru instituție.
        { provide: APP_GUARD, useClass: FeatureGuard },
        // Ultima: acțiunile periculoase cer o confirmare recentă a identității.
        { provide: APP_GUARD, useClass: RecentAuthGuard },
      ],
      exports: [CONFIG, MAILER],
    };
  }
}

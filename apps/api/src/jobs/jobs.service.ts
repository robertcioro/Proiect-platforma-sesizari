import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Db } from '@sesizo/db';
import { sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import { PlatformStatsService } from '../platform/platform-stats.service.js';
import { SystemHealthService } from '../platform/system-health.service.js';
import { WeeklyReportService } from '../platform/weekly-report.service.js';
import { CitizenAuthService } from '../citizen/citizen-auth.service.js';
import { PrivacyService } from '../privacy/privacy.service.js';
import { AppointmentJobsService } from '../appointments/appointment-jobs.service.js';
import { CitySubscriptionsService } from '../city-map/city-subscriptions.js';
import { DeadlinesService } from './deadlines.service.js';

// Cheie fixă pentru lacătul PostgreSQL: cu mai multe servere, sarcinile rulează pe unul singur o dată.
const JOBS_LOCK_KEY = 74_200_301;

export interface JobsRunSummary {
  ran: boolean;
  institutions: number;
  retried: number;
  dueSoon: number;
  overdue: number;
  digests: number;
  /** Sesizări și programări ale căror date personale au fost șterse (perioada a trecut). */
  anonymized: number;
  /** Sesizări respinse automat (email neconfirmat în 72 de ore). */
  unconfirmed: number;
  /** Instituții cu scorul de sănătate salvat azi în istoric (o dată pe zi). */
  healthSnapshots: number;
  /** Rapoarte de luni trimise proprietarilor platformei (o dată pe săptămână). */
  weeklyReports: number;
  /** Programări neconfirmate la timp, marcate „expirate”. */
  appointmentsExpired: number;
  /** Reamintiri de programare trimise (cu 24 și cu 2 ore înainte). */
  appointmentReminders: number;
  /** Emailuri „s-a eliberat o oră” trimise celor de pe lista de așteptare. */
  appointmentWaitlist: number;
  /** Emailuri „în zona ta” trimise abonaților hărții orașului. */
  cityUpdates: number;
  errors: number;
}

/** Sarcinile automate, rulate periodic (implicit la 5 minute). */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Jobs');
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
    private readonly deadlines: DeadlinesService,
    private readonly privacy: PrivacyService,
    private readonly platformStats: PlatformStatsService,
    private readonly weekly: WeeklyReportService,
    private readonly systemHealth: SystemHealthService,
    private readonly citizens: CitizenAuthService,
    private readonly appointmentJobs: AppointmentJobsService,
    private readonly citySubscriptions: CitySubscriptionsService,
  ) {}

  /** Ziua (în România) pentru care s-a salvat deja scorul de sănătate (o dată pe zi). */
  private healthDay: string | null = null;

  onApplicationBootstrap() {
    if (!this.config.jobs.enabled) return;
    this.timer = setInterval(() => void this.tick(), this.config.jobs.intervalMs);
    this.timer.unref();
    // Prima rulare la scurt timp după pornire.
    setTimeout(() => void this.tick(), 5_000).unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const s = await this.runOnce();
      if (s.ran && (s.retried || s.dueSoon || s.overdue || s.digests || s.errors)) {
        this.logger.log(
          `Retrimise: ${s.retried}, alerte termen: ${s.dueSoon}, depășiri: ${s.overdue}, rezumate: ${s.digests}, erori: ${s.errors}`,
        );
      }
    } catch (e) {
      this.logger.error(`Sarcinile automate au eșuat: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** O rulare completă, pentru toate instituțiile. (Și apelată direct de teste.) */
  async runOnce(now = new Date()): Promise<JobsRunSummary> {
    const summary: JobsRunSummary = {
      ran: false,
      institutions: 0,
      retried: 0,
      dueSoon: 0,
      overdue: 0,
      digests: 0,
      anonymized: 0,
      unconfirmed: 0,
      healthSnapshots: 0,
      weeklyReports: 0,
      appointmentsExpired: 0,
      appointmentReminders: 0,
      appointmentWaitlist: 0,
      cityUpdates: 0,
      errors: 0,
    };
    // Lacătul ține cât tranzacția; dacă altă rulare îl are deja, sărim peste.
    await this.db.transaction(async (tx) => {
      const [lock] = await tx.execute<{ ok: boolean }>(
        sql`select pg_try_advisory_xact_lock(${JOBS_LOCK_KEY}) as ok`,
      );
      if (!lock?.ok) return;
      summary.ran = true;

      const ids = await this.db.execute<{ institution_id: string }>(
        sql`select institution_id from system_institution_ids()`,
      );
      summary.institutions = ids.length;
      for (const { institution_id: id } of ids) {
        // O problemă la o instituție nu le oprește pe celelalte.
        try {
          summary.retried += await this.notifier.retryFailed(id);
          const alerts = await this.deadlines.runAlerts(id);
          summary.dueSoon += alerts.dueSoon;
          summary.overdue += alerts.overdue;
          if (await this.deadlines.runDailyDigest(id, now)) summary.digests += 1;
          // Protecția datelor: emailurile vechi, codurile și sesiunile expirate.
          summary.anonymized += await this.privacy.cleanup(id, now);
          summary.unconfirmed += await this.privacy.rejectUnconfirmed(id, now);
          const ap = await this.appointmentJobs.run(id, now);
          summary.appointmentsExpired += ap.expired;
          summary.appointmentReminders += ap.reminders;
          summary.appointmentWaitlist += ap.waitlist;
          summary.cityUpdates += await this.citySubscriptions.run(id, now);
          summary.anonymized += ap.anonymized;
        } catch (e) {
          summary.errors += 1;
          this.logger.error(`Instituția ${id}: ${(e as Error).message}`);
        }
      }
      // Conturile de cetățeni neconfirmate sau nefolosite de 2 ani.
      try {
        await this.citizens.cleanupAccounts(now);
      } catch (e) {
        summary.errors += 1;
        this.logger.error(`Conturile de cetățeni: ${(e as Error).message}`);
      }
    });
    // Istoricul scorului de sănătate (tabloul platformei): o dată pe zi.
    const today = now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' });
    if (summary.ran && this.healthDay !== today) {
      try {
        summary.healthSnapshots = await this.platformStats.snapshot();
        await this.platformStats.benchmarks();
        this.healthDay = today;
      } catch (e) {
        summary.errors += 1;
        this.logger.error(`Scorul de sănătate: ${(e as Error).message}`);
      }
    }
    // Raportul de luni dimineață al platformei (o dată pe săptămână, după ora 7).
    if (summary.ran) {
      try {
        summary.weeklyReports = await this.weekly.maybeSend(now);
      } catch (e) {
        summary.errors += 1;
        this.logger.error(`Raportul de luni: ${(e as Error).message}`);
      }
    }
    // Pentru „Sănătatea tehnică”: când au rulat ultima dată și cu ce rezultat.
    if (summary.ran) this.systemHealth.recordJobs({ ...summary });
    return summary;
  }
}

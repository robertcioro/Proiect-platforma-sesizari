import 'server-only';
import type { ReportChannel, ReportStatus, StaffRole, Features } from '@sesizo/shared';
import { cookies } from 'next/headers';
import { apiInternalUrl } from './config';

export interface Me {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  /** Adresa nouă care așteaptă confirmarea (din „Contul meu”). */
  pendingEmail: string | null;
  role: StaffRole;
  /** Modul suport: sesiune deschisă de proprietarul platformei (motiv, până când). */
  support: { reason: string; until: string } | null;
  institution: {
    id: string;
    name: string;
    slug: string;
    branding: { actionColor?: string; actionHoverColor?: string; logoVersion: number | null };
    /** Funcțiile pornite de proprietarul platformei (cele oprite se ascund). */
    features: Features;
    /** Centrul hărții primăriei (din setări), dacă e ales. */
    map: { lat: number; lng: number; zoom: number } | null;
  };
  /** Cheile de securitate ale contului; proprietarul platformei trebuie să aibă cel puțin una. */
  security: { passkeys: number; passkeyRequired: boolean };
}

export interface ReportListItem {
  id: string;
  code: string;
  status: ReportStatus;
  category: { id: string; name: string };
  title: string | null;
  description: string | null;
  address: string | null;
  location: { lat: number; lng: number };
  createdAt: string;
  dueAt: string;
  isOverdue: boolean;
  /** Trimisă fără cod, emailul încă neconfirmat: neînregistrată, termenul nu curge. */
  unconfirmed: boolean;
  isMine: boolean;
  /** Calea: „online” (portal) sau primită de funcționar (telefon, ghișeu, hârtie, email). */
  channel: ReportChannel;
  photoCount: number;
  /** Cetățeni care au confirmat că problema îi afectează și pe ei. */
  supporters: number;
}

export interface HistoryEntry {
  fromStatus: ReportStatus | null;
  toStatus: ReportStatus;
  actorName: string | null;
  note: string | null;
  publicNote: string | null;
  createdAt: string;
}

export interface PossibleDuplicate {
  id: string;
  code: string;
  title: string;
  status: ReportStatus;
  distanceM: number;
  createdAt: string;
  supporters: number;
  hasPhoto: boolean;
}

export interface NoteEntry {
  text: string;
  author: string | null;
  createdAt: string;
}

export interface ReportDetail extends Omit<ReportListItem, 'photoCount' | 'isMine'> {
  /** Sesizări deschise, de același tip, foarte aproape (posibil aceeași problemă). */
  possibleDuplicates: PossibleDuplicate[];
  /** Dacă sesizarea a fost unită cu alta: sesizarea păstrată. */
  mergedInto: { id: string; code: string } | null;
  /** Numărul de înregistrare oficial, ex. „Nr. 12 / 21.10.2026”. */
  registration: string | null;
  /** Termenul legal de răspuns (30 de zile de la înregistrare); null cât e neconfirmată. */
  legalDueAt: string | null;
  /** Harta publică: afișată acum / poate fi afișată (a fost validată). */
  isPublic: boolean;
  canBePublic: boolean;
  citizenFeedback: 'satisfied' | 'unsatisfied' | null;
  notes: NoteEntry[];
  reporterEmail: string | null;
  reporterName: string | null;
  reporterPhone: string | null;
  /** Primită de funcționar: cine a introdus-o. */
  createdBy: { name: string } | null;
  suggestedDepartmentId: string | null;
  department: { id: string; name: string } | null;
  assignee: { id: string; name: string } | null;
  redirectedTo: string | null;
  attachments: Array<{ id: string; kind: string; width: number; height: number }>;
  history: HistoryEntry[];
}

export interface NamedItem {
  id: string;
  name: string;
}

export interface Template {
  id: string;
  title: string;
  body: string;
}

export interface ReportStats {
  newToday: number;
  toValidate: number;
  inProgress: number;
  overdue: number;
  avgResolutionDays: number | null;
  /** Ultimele 7 zile (ultima = azi): primite și rezolvate pe zi, pentru mini-grafice. */
  last7: { received: number[]; resolved: number[] };
}

type Result<T> = { ok: true; data: T } | { ok: false; status: 401 | 403 | 404 };

/** Cerere de pe server către API, cu cookie-ul de sesiune al utilizatorului. */
async function apiGet<T>(path: string): Promise<Result<T>> {
  const sid = (await cookies()).get('sid')?.value;
  if (!sid) return { ok: false, status: 401 };
  const res = await fetch(`${apiInternalUrl()}${path}`, {
    headers: { Cookie: `sid=${sid}` },
    cache: 'no-store',
  });
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    return { ok: false, status: res.status };
  }
  if (!res.ok) throw new Error(`API ${path}: ${res.status}`);
  return { ok: true, data: (await res.json()) as T };
}

export async function getMe(): Promise<Me | null> {
  const r = await apiGet<Me>('/auth/me');
  return r.ok ? r.data : null;
}

export interface Passkey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export const getPasskeys = () => apiGet<Passkey[]>('/auth/passkeys');

export type ReportFilter = 'all' | 'new' | 'overdue' | 'mine';

export function getReports(filter: ReportFilter, q: string | undefined, confirmedOnly = false) {
  const params = new URLSearchParams({ filter });
  if (q) params.set('q', q);
  if (confirmedOnly) params.set('confirmed', '1');
  return apiGet<ReportListItem[]>(`/reports?${params}`);
}

export interface ReportMapPoint {
  id: string;
  code: string;
  status: ReportStatus;
  category: string;
  title: string | null;
  address: string | null;
  location: { lat: number; lng: number };
  dueAt: string;
  isOverdue: boolean;
}

/** Harta din panou: aceleași filtre ca lista; „resolved” = și rezolvatele din ultimele 30 de zile. */
export function getReportsMap(
  filter: ReportFilter,
  q: string | undefined,
  opts: { confirmedOnly?: boolean; resolved?: boolean } = {},
) {
  const params = new URLSearchParams({ filter });
  if (q) params.set('q', q);
  if (opts.confirmedOnly) params.set('confirmed', '1');
  if (opts.resolved) params.set('resolved', '1');
  return apiGet<{ truncated: boolean; points: ReportMapPoint[] }>(`/reports/map?${params}`);
}

// ---------- Harta orașului ----------

export type CityKind = 'outage' | 'announcement' | 'works' | 'investment' | 'event' | 'place';
export type OutageUtility = 'water' | 'sewer' | 'power' | 'gas' | 'heating' | 'road' | 'other';
export interface MapItem {
  id: string;
  kind: CityKind;
  utility: OutageUtility | null;
  title: string;
  description: string | null;
  address: string | null;
  location: { lat: number; lng: number };
  radiusMeters: number | null;
  status: 'planned' | 'active' | 'done';
  startsAt: string;
  endsAt: string | null;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
}
/** „current”: în plan sau în desfășurare, plus cele încheiate în ultimele 7 zile. */
export const getMapItems = (view: 'current' | 'all' = 'current') =>
  apiGet<MapItem[]>(`/staff/map-items?view=${view}`);

export const getReportStats = () => apiGet<ReportStats>('/reports/stats');

export function getReport(id: string) {
  return apiGet<ReportDetail>(`/reports/${encodeURIComponent(id)}`);
}

export const getDepartments = () =>
  apiGet<Array<NamedItem & { email: string | null }>>('/departments');
export const getStaff = () => apiGet<Array<NamedItem & { role: StaffRole }>>('/staff');
export const getTemplates = () => apiGet<Template[]>('/response-templates');

export interface FieldTask {
  id: string;
  code: string;
  status: ReportStatus;
  title: string;
  category: string;
  address: string | null;
  location: { lat: number; lng: number };
  dueAt: string;
  isOverdue: boolean;
}

export interface FieldList {
  counts: { mine: number; team: number };
  hasTeam: boolean;
  items: FieldTask[];
}

export interface FieldTaskDetail extends FieldTask {
  description: string | null;
  isMine: boolean;
  canClaim: boolean;
  attachments: Array<{ id: string; kind: 'citizen' | 'before' | 'after' }>;
  notes: NoteEntry[];
}

export const getFieldTasks = (scope: 'mine' | 'team') =>
  apiGet<FieldList>(`/field/tasks?scope=${scope}`);
export const getFieldTask = (id: string) =>
  apiGet<FieldTaskDetail>(`/field/tasks/${encodeURIComponent(id)}`);

// ---------- Administrare ----------

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: 'operator' | 'field_worker' | 'admin';
  departmentId: string | null;
  departmentName: string | null;
  isActive: boolean;
  has2fa: boolean;
  isLocked: boolean;
  invitationPending: boolean;
  isMe: boolean;
  lastLoginAt: string | null;
  /** Contul de suport al platformei (doar pentru citire). */
  isSupport: boolean;
}

export interface AdminDepartment {
  id: string;
  name: string;
  email: string | null;
  members: number;
}

export interface AdminCategory {
  id: string;
  name: string;
  examples: string | null;
  slaHours: number;
  defaultDepartmentId: string | null;
  departmentName: string | null;
  position: number;
  isActive: boolean;
  reports: number;
}

export interface AdminTemplate {
  id: string;
  title: string;
  body: string;
  position: number;
  isActive: boolean;
}

export interface AuditEntry {
  id: number;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export const getAdminUsers = () => apiGet<AdminUser[]>('/admin/users');
export const getAdminDepartments = () => apiGet<AdminDepartment[]>('/admin/departments');
export const getAdminCategories = () => apiGet<AdminCategory[]>('/admin/categories');

// ---------- Programări (setări) ----------

export interface AppointmentService {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  bring: string[];
  departmentId: string;
  requiresApproval: boolean;
  isActive: boolean;
  deskIds: string[];
}
export interface AppointmentDesk {
  id: string;
  name: string;
  location: string | null;
  isActive: boolean;
}
export interface AppointmentHoursItem {
  deskId: string;
  weekday: number;
  startMinute: number;
  endMinute: number;
}
export interface AppointmentException {
  id: string;
  deskId: string | null;
  day: string;
  kind: 'closed' | 'hours';
  startMinute: number | null;
  endMinute: number | null;
  note: string | null;
}
export interface AppointmentSetup {
  services: AppointmentService[];
  desks: AppointmentDesk[];
  hours: AppointmentHoursItem[];
  exceptions: AppointmentException[];
  departments: Array<{ id: string; name: string }>;
  messages: { greeting: string | null; contact: string | null };
  retentionDays: number;
  holidaysClosed: boolean;
  holidays: Array<{ day: string; name: string }>;
}
export const getAppointmentSetup = () => apiGet<AppointmentSetup>('/admin/appointments/setup');
export const getAdminTemplates = () => apiGet<AdminTemplate[]>('/admin/templates');
export const getAuditIntegrity = () =>
  apiGet<{ checked: number; intact: boolean; brokenAt: string | null }>('/admin/audit/integrity');
export function getAudit(filters: { action?: string; from?: string; to?: string }) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
  return apiGet<AuditEntry[]>(`/admin/audit?${p}`);
}

// ---------- Rapoarte (dashboard) ----------

export interface Dashboard {
  period: { from: string; to: string };
  totals: {
    received: number;
    resolved: number;
    resolutionRate: number | null;
    onTimeRate: number | null;
    avgResolutionDays: number | null;
    rejectedOrRedirected: number;
    openNow: number;
    overdueNow: number;
    satisfied: number;
    unsatisfied: number;
  };
  daily: Array<{ day: string; received: number; resolved: number }>;
  byCategory: Array<{
    name: string;
    received: number;
    resolved: number;
    avgResolutionDays: number | null;
    overdueNow: number;
    satisfied: number;
    unsatisfied: number;
  }>;
  /** Ultimele sesizări redeschise de cetățeni nemulțumiți (cu comentariul lor, dacă există). */
  complaints: Array<{
    id: string;
    code: string;
    category: string;
    at: string;
    comment: string | null;
  }>;
  byDepartment: Array<{
    name: string;
    assigned: number;
    resolved: number;
    avgResolutionDays: number | null;
    openNow: number;
    overdueNow: number;
  }>;
  /** Pe ce cale au venit sesizările din perioadă (toate căile, și cele cu zero). */
  byChannel: Array<{ channel: ReportChannel; received: number }>;
  heatmap: Array<{ lat: number; lng: number; count: number }>;
  map: { lat: number; lng: number; zoom: number } | null;
  /** „Cum stați față de alții” (ultimele 90 de zile; praguri anonime ale platformei). */
  benchmark: {
    minInstitutions: number;
    metrics: Array<{
      metric: 'avgDays' | 'onTimeRate' | 'satisfactionRate';
      value: number | null;
      lowerIsBetter: boolean;
      platform: { institutions: number; p25: number; p50: number; p75: number } | null;
      position: 'top' | 'aboveMedian' | 'belowMedian' | 'bottom' | null;
    }>;
  };
}

export function getDashboard(period: { from?: string; to?: string }) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(period)) if (v) p.set(k, v);
  return apiGet<Dashboard>(`/admin/dashboard?${p}`);
}

// ---------- Aspect (branding) ----------

export interface AdminBranding {
  actionColor: string | null;
  defaultColor: string;
  logo: { version: number; width: number; height: number } | null;
}

export const getAdminBranding = () => apiGet<AdminBranding>('/admin/branding');

// ---------- Platforma (proprietarul platformei) ----------

export interface PlatformInstitution {
  id: string;
  slug: string;
  name: string;
  isListed: boolean;
  suspendedAt: string | null;
  createdAt: string;
  staffCount: number;
  adminCount: number;
  reportsThisMonth: number;
  lastReportAt: string | null;
  lastLoginAt: string | null;
  features: Features;
  /** null = în pregătire (asistentul „Adaugă un client”). */
  launchedAt: string | null;
  onboardingStep: number;
}

export const getPlatformInstitutions = () =>
  apiGet<PlatformInstitution[]>('/platform/institutions');

// ---------- Date personale ----------

export interface AdminPrivacy {
  dpoName: string | null;
  dpoEmail: string | null;
  retentionMonths: number;
}

export const getAdminPrivacy = () => apiGet<AdminPrivacy>('/admin/privacy');

export interface AdminRegistry {
  year: number;
  lastNumber: number;
  nextNumber: number;
}

export const getAdminRegistry = () => apiGet<AdminRegistry>('/admin/registry');

// ---------- Asistentul „Adaugă un client” ----------

export type InstitutionType = 'municipiu' | 'oras' | 'comuna' | 'cj' | 'utilitati';

export interface StructureItem {
  category: string;
  examples: string;
  slaHours: number;
  department: string;
}

export interface OnboardingState {
  id: string;
  name: string;
  slug: string;
  launchedAt: string | null;
  step: number;
  type: InstitutionType | null;
  map: { lat: number; lng: number; zoom: number } | null;
  actionColor: string | null;
  logoVersion: number | null;
  categories: StructureItem[];
  departments: string[];
  features: Features;
  nextRegistrationNumber: number;
  privacy: { dpoName: string | null; dpoEmail: string | null; retentionMonths: number };
  people: Array<{
    id: string;
    name: string;
    email: string;
    role: StaffRole;
    department: string | null;
    active: boolean;
  }>;
}

export const getOnboarding = (id: string) =>
  apiGet<OnboardingState>(`/platform/onboarding/${encodeURIComponent(id)}`);
export const getOnboardingTemplates = () =>
  apiGet<Record<InstitutionType, StructureItem[]>>('/platform/onboarding/templates');

// ---------- Tabloul de bord al platformei ----------

export type HealthReason =
  | { key: 'overdue'; lost: number; overdue: number; open: number }
  | { key: 'slow'; lost: number; days: number }
  | { key: 'noResolutions'; lost: number }
  | { key: 'inactive'; lost: number; days: number | null }
  | { key: 'unsatisfied'; lost: number; percent: number }
  | { key: 'noFeedback'; lost: number }
  | { key: 'noAdmin'; lost: number };

export interface Health {
  score: number;
  level: 'good' | 'warning' | 'critical';
  reasons: HealthReason[];
}

export interface PulseEvent {
  kind: 'received' | 'resolved';
  institution: string;
  category: string;
  at: string;
  lat: number;
  lng: number;
}

export type DashboardPeriod = 'today' | 'month' | 'year';

export interface PlatformDashboard {
  period: DashboardPeriod;
  totals: {
    received: number;
    receivedPrev: number;
    resolved: number;
    resolvedPrev: number;
    total: number;
    open: number;
    overdue: number;
    avgDays: number | null;
    satisfied: number;
    unsatisfied: number;
  };
  roles: Array<{ role: 'admin' | 'operator' | 'field_worker'; active: number; pending: number }>;
  usersTotal: number;
  institutionCounts: { active: number; draft: number; suspended: number };
  months: Array<{ day: string; received: number; resolved: number }>;
  alerts: Array<{
    key: 'noAdmin' | 'manyOverdue' | 'inactive' | 'emailsFailed' | 'draftStalled';
    institutionId: string;
    institution: string;
    value: number;
  }>;
  institutions: Array<{
    id: string;
    slug: string;
    name: string;
    state: 'active' | 'draft' | 'suspended';
    onboardingStep: number;
    map: { lat: number; lng: number; zoom: number } | null;
    received: number;
    resolved: number;
    open: number;
    overdue: number;
    avgDays: number | null;
    users: number;
    resolvedShare: number | null;
    health: Health;
    scoreWeekAgo: number | null;
  }>;
  recent: PulseEvent[];
}

export const getPlatformDashboard = (period: DashboardPeriod) =>
  apiGet<PlatformDashboard>(`/platform/dashboard?period=${period}`);

export interface PlatformSystem {
  emails: { sent24h: number; failed24h: number; retrying: number };
  storage: { photos: number; photoBytes: number; dbBytes: number };
  startedAt: string;
  errors24h: number;
  recentErrors: Array<{ at: string; method: string; route: string; status: number }>;
  lastJobs: { at: string; summary: Record<string, number | boolean> } | null;
  /** Copia de siguranță: se configurează la găzduire (încă nu). */
  backup: null | { lastOkAt: string };
}

export const getPlatformSystem = () => apiGet<PlatformSystem>('/platform/system');

export interface DemoRequest {
  id: string;
  name: string;
  organization: string;
  orgType: 'public' | 'association' | 'business' | 'other';
  email: string;
  phone: string | null;
  message: string | null;
  createdAt: string;
  handledAt: string | null;
}

export const getDemoRequests = () => apiGet<DemoRequest[]>('/platform/demo-requests');

// ---------- Programări (personal) ----------

export type AppointmentStatus =
  | 'pending_confirm'
  | 'awaiting_approval'
  | 'confirmed'
  | 'cancelled_by_citizen'
  | 'cancelled_by_staff'
  | 'completed'
  | 'no_show'
  | 'expired';

export interface StaffAppointment {
  id: string;
  code: string;
  status: AppointmentStatus;
  serviceId: string;
  deskId: string;
  startsAt: string;
  endsAt: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  note: string | null;
  staffMessage: string | null;
  checkedInAt: string | null;
}

export interface StaffAppointments {
  from: string;
  days: number;
  scope: 'all' | 'department' | 'none';
  services: Array<{
    id: string;
    name: string;
    requiresApproval: boolean;
    durationMinutes: number;
    isActive: boolean;
  }>;
  desks: Array<{ id: string; name: string }>;
  blocks: Array<{
    id: string;
    deskId: string;
    startsAt: string;
    endsAt: string;
    reason: string | null;
  }>;
  appointments: StaffAppointment[];
}

export function getStaffAppointments(q: {
  from?: string;
  days: number;
  deskId?: string;
  serviceId?: string;
}) {
  const params = new URLSearchParams({ days: String(q.days) });
  if (q.from) params.set('from', q.from);
  if (q.deskId) params.set('deskId', q.deskId);
  if (q.serviceId) params.set('serviceId', q.serviceId);
  return apiGet<StaffAppointments>(`/staff/appointments?${params}`);
}

export interface AppointmentReportCounts {
  total: number;
  completed: number;
  noShow: number;
  cancelledByCitizen: number;
  cancelledByStaff: number;
  upcoming: number;
  noShowRate: number | null;
}

export interface AppointmentReport {
  from: string;
  to: string;
  scope: 'all' | 'department' | 'none';
  totals: AppointmentReportCounts;
  days: Array<{ day: string; count: number }>;
  services: Array<
    AppointmentReportCounts & {
      id: string;
      name: string;
      firstFreeAt: string | null;
      waitDays: number | null;
    }
  >;
  avgWaitDays: number | null;
}

export function getAppointmentReport(q: { from?: string; to?: string }) {
  const params = new URLSearchParams();
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  return apiGet<AppointmentReport>(`/staff/appointments/report?${params}`);
}

// ---------- Sesizări primite de funcționar ----------
export interface IntakeCategory {
  id: string;
  name: string;
  examples: string | null;
}
/** Tipurile de probleme ale primăriei (aceleași ca în formularul cetățenilor). */
export const getIntakeCategories = (slug: string) =>
  apiGet<{ categories: IntakeCategory[] }>(`/public/institutions/${slug}`);

export interface ReportReceipt {
  code: string;
  channel: ReportChannel;
  registration: string | null;
  createdAt: string;
  legalDueAt: string;
  category: string;
  address: string | null;
  institution: string;
  trackingUrl: string;
}
export const getReportReceipt = (id: string) => apiGet<ReportReceipt>(`/reports/${id}/receipt`);

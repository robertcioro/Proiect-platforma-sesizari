import 'server-only';
import type { Branding } from '@sesizo/ui';

export interface InstitutionSummary {
  slug: string;
  name: string;
}

/** O primărie din lista de pe prima pagină (culoare, stemă, centrul hărții, rezolvate luna asta). */
export interface InstitutionListItem extends InstitutionSummary {
  color: string | null;
  logoVersion: number | null;
  center: { lat: number; lng: number } | null;
  resolvedThisMonth: number;
}

export interface InstitutionPage extends InstitutionSummary {
  branding: Branding;
  map: { lat: number; lng: number; zoom: number } | null;
  privacy: { dpoName: string | null; dpoEmail: string | null; retentionMonths: number };
  categories: Array<{ id: string; name: string; examples: string | null }>;
  /** Funcțiile pornite pentru cetățeni (cele oprite de platformă se ascund). */
  features: {
    publicMap: boolean;
    supporters: boolean;
    myReports: boolean;
    appointments: boolean;
    cityMap: boolean;
  };
}

function apiUrl(path: string) {
  return `${process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:3001'}${path}`;
}

export async function getInstitutions(): Promise<InstitutionListItem[]> {
  const res = await fetch(apiUrl('/public/institutions'), { cache: 'no-store' });
  if (!res.ok) throw new Error(`API /public/institutions: ${res.status}`);
  return (await res.json()) as InstitutionListItem[];
}

/** null = primăria nu există (sau nu e listată). */
export async function getInstitution(slug: string): Promise<InstitutionPage | null> {
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return null;
  const res = await fetch(apiUrl(`/public/institutions/${slug}`), { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API /public/institutions/${slug}: ${res.status}`);
  return (await res.json()) as InstitutionPage;
}

export interface TrackingView {
  code: string;
  /** Numărul de înregistrare oficial, ex. „Nr. 12 / 21.10.2026”. */
  registration: string | null;
  /** Autorul sesizării sau un susținător (link doar pentru citit). */
  viewer: 'reporter' | 'supporter';
  /** Emailul autorului e confirmat (altfel sesizarea așteaptă confirmarea, fără număr). */
  confirmed: boolean;
  supporters: number;
  /** Sesizarea a fost unită cu alta (aceeași problemă): linkul spre sesizarea păstrată. */
  mergedInto: { code: string; trackingToken: string } | null;
  institution: { slug: string; name: string };
  status:
    | 'new'
    | 'validated'
    | 'assigned'
    | 'in_progress'
    | 'resolved'
    | 'rejected'
    | 'redirected'
    | 'closed';
  title: string;
  category: string;
  address: string | null;
  department: string | null;
  redirectedTo: string | null;
  createdAt: string;
  legalDeadline: string;
  hasPhoto: boolean;
  hasAfterPhoto: boolean;
  feedback: 'satisfied' | 'unsatisfied' | null;
  canGiveFeedback: boolean;
  /** Autorul poate trimite un text sau o poză în plus (cât sesizarea e deschisă). */
  canAddDetail: boolean;
  /** Ce a adăugat autorul după trimitere; „photo” = numărul pozei (/photo?n=…). */
  details: Array<{ text: string | null; photo: number | null; at: string }>;
  /** Numărul sesizării, dacă poate fi distribuită (e pe harta publică și încă deschisă). */
  shareCode: string | null;
  steps: Array<{ status: TrackingView['status']; at: string }>;
  messages: Array<{ text: string; at: string }>;
}

/** null = link invalid sau sesizare inexistentă. */
export async function getTracking(token: string): Promise<TrackingView | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const res = await fetch(apiUrl(`/public/track/${token}`), { cache: 'no-store' });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`API /public/track: ${res.status}`);
  return (await res.json()) as TrackingView;
}

// ---------- Confirmarea din email ----------

export type ConfirmOutcome =
  | {
      ok: true;
      kind: 'report' | 'support';
      code: string;
      trackingToken: string;
      registration: string | null;
      alreadyConfirmed: boolean;
      /** Autorul a încercat să-și susțină propria sesizare. */
      ownReport: boolean;
    }
  | { ok: false; reason: 'expired' | 'cancelled' | 'closed' };

/** Clicul pe „Confirmă” din email: serverul paginii trimite confirmarea la API. */
export async function confirmFromEmail(slug: string, token: string): Promise<ConfirmOutcome> {
  if (!/^[A-Za-z0-9_-]{40,1000}$/.test(token)) return { ok: false, reason: 'expired' };
  const res = await fetch(apiUrl(`/public/institutions/${slug}/confirmations/${token}`), {
    method: 'POST',
    cache: 'no-store',
  });
  if (res.ok) {
    return {
      ok: true,
      ...((await res.json()) as Omit<Extract<ConfirmOutcome, { ok: true }>, 'ok'>),
    };
  }
  const body = (await res.json().catch(() => ({}))) as { code?: string };
  if (body.code === 'report_cancelled') return { ok: false, reason: 'cancelled' };
  if (body.code === 'support_closed') return { ok: false, reason: 'closed' };
  if (res.status === 404 || res.status === 400) return { ok: false, reason: 'expired' };
  throw new Error(`API confirmare: ${res.status}`);
}

// ---------- Sesizările mele ----------

export interface MyReportItem {
  code: string;
  registration: string | null;
  category: string;
  title: string | null;
  /** Adresa scrisă de cetățean (doar la sesizările trimise de el). */
  address: string | null;
  status: TrackingView['status'];
  createdAt: string;
  trackingToken: string;
}

export interface MyReports {
  institution: { slug: string; name: string };
  reported: MyReportItem[];
  supported: MyReportItem[];
}

/** null = link expirat, modificat sau al altei instituții. */
export async function getMyReports(slug: string, token: string): Promise<MyReports | null> {
  if (!/^[A-Za-z0-9_-]{40,1000}$/.test(token)) return null;
  const res = await fetch(apiUrl(`/public/institutions/${slug}/my-reports/${token}`), {
    cache: 'no-store',
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`API /public/institutions/${slug}/my-reports: ${res.status}`);
  return (await res.json()) as MyReports;
}

// ---------- Harta publică ----------

export interface PublicReport {
  code: string;
  title: string;
  category: { id: string; name: string };
  status: 'validated' | 'assigned' | 'in_progress' | 'resolved' | 'closed';
  state: 'open' | 'resolved';
  lat: number;
  lng: number;
  createdAt: string;
  supporters: number;
}

export interface MapFilters {
  categorie?: string;
  stare: 'open' | 'resolved' | 'all';
  zile: 30 | 90 | 365;
}

export async function getPublicMap(slug: string, f: MapFilters): Promise<PublicReport[]> {
  const q = new URLSearchParams({ stare: f.stare, zile: String(f.zile) });
  if (f.categorie) q.set('categorie', f.categorie);
  const res = await fetch(apiUrl(`/public/institutions/${slug}/map?${q}`), { cache: 'no-store' });
  if (!res.ok) throw new Error(`API /map: ${res.status}`);
  return (await res.json()) as PublicReport[];
}

/** null = sesizarea nu există sau nu e publică. */
export async function getPublicReport(slug: string, code: string): Promise<PublicReport | null> {
  if (!/^SZ-\d{4}-\d{6}$/i.test(code)) return null;
  const res = await fetch(apiUrl(`/public/institutions/${slug}/public-reports/${code}`), {
    cache: 'no-store',
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`API /public-reports: ${res.status}`);
  return (await res.json()) as PublicReport;
}

export interface PublicStats {
  last30Days: { received: number; resolved: number; receivedResolved: number };
  avgResolutionDays: number | null;
  recentResolved: Array<{
    code: string;
    title: string;
    category: string;
    resolvedAt: string;
    days: number;
  }>;
}

/** Cifrele primăriei; null dacă nu se pot citi (pagina merge și fără ele). */
export async function getPublicStats(slug: string): Promise<PublicStats | null> {
  const res = await fetch(apiUrl(`/public/institutions/${slug}/stats`), { cache: 'no-store' });
  return res.ok ? ((await res.json()) as PublicStats) : null;
}

// ---------- Programări ----------

export interface AppointmentServiceItem {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  bring: string[];
  requiresApproval: boolean;
}

/** Serviciile și cât păstrează primăria datele (pentru informarea de pe pagină). */
export async function getAppointmentServices(
  slug: string,
): Promise<{ services: AppointmentServiceItem[]; retentionDays: number }> {
  const res = await fetch(apiUrl(`/public/institutions/${slug}/appointments/services`), {
    cache: 'no-store',
  });
  if (res.status === 404) return { services: [], retentionDays: 90 };
  if (!res.ok) throw new Error(`API servicii programări: ${res.status}`);
  return (await res.json()) as { services: AppointmentServiceItem[]; retentionDays: number };
}

export interface MyAppointment {
  code: string;
  status:
    | 'pending_confirm'
    | 'awaiting_approval'
    | 'confirmed'
    | 'cancelled_by_citizen'
    | 'cancelled_by_staff'
    | 'completed'
    | 'no_show'
    | 'expired';
  serviceId: string;
  service: string;
  bring: string[];
  startsAt: string;
  endsAt: string;
  location: string;
  staffMessage: string | null;
  contact: string | null;
  canChange: boolean;
}

const SEALED = /^[A-Za-z0-9_-]{40,1000}$/;

/** Rezultatul unei acțiuni pe programare (confirmare, anulare). */
export type AppointmentOutcome =
  | { ok: true; appointment: MyAppointment; manageToken?: string }
  | { ok: false; reason: 'invalid' | 'expired' | 'closed' };

async function appointmentCall(
  slug: string,
  path: string,
  method: 'GET' | 'POST',
): Promise<AppointmentOutcome> {
  const res = await fetch(apiUrl(`/public/institutions/${slug}/appointments/${path}`), {
    method,
    cache: 'no-store',
  });
  const body = (await res.json().catch(() => ({}))) as MyAppointment & {
    code?: string;
    manageToken?: string;
  };
  if (res.ok) {
    const { manageToken, ...appointment } = body;
    return { ok: true, appointment, manageToken };
  }
  if (body.code === 'appointment_expired') return { ok: false, reason: 'expired' };
  if (body.code === 'appointment_closed') return { ok: false, reason: 'closed' };
  if (res.status === 404 || res.status === 400) return { ok: false, reason: 'invalid' };
  throw new Error(`API programări: ${res.status}`);
}

export async function confirmAppointment(slug: string, token: string) {
  if (!SEALED.test(token)) return { ok: false, reason: 'invalid' } as const;
  return appointmentCall(slug, `confirm/${token}`, 'POST');
}

/** Lista de așteptare: confirmarea sau renunțarea din linkul din email. */
export async function waitlistAction(
  slug: string,
  kind: 'confirm' | 'leave',
  token: string,
): Promise<{ ok: true; service?: string; serviceId?: string } | { ok: false }> {
  if (!SEALED.test(token)) return { ok: false };
  const res = await fetch(
    apiUrl(`/public/institutions/${slug}/appointments/waitlist/${kind}/${token}`),
    { method: 'POST', cache: 'no-store' },
  );
  if (res.ok) {
    const body = (await res.json().catch(() => ({}))) as { service?: string; serviceId?: string };
    return { ok: true, service: body.service, serviceId: body.serviceId };
  }
  if (res.status === 404 || res.status === 400) return { ok: false };
  throw new Error(`API lista de așteptare: ${res.status}`);
}

export async function getMyAppointment(slug: string, token: string) {
  if (!SEALED.test(token)) return { ok: false, reason: 'invalid' } as const;
  return appointmentCall(slug, `manage/${token}`, 'GET');
}

export async function cancelMyAppointment(slug: string, token: string) {
  if (!SEALED.test(token)) return { ok: false, reason: 'invalid' } as const;
  return appointmentCall(slug, `manage/${token}/cancel`, 'POST');
}

// ---------- Harta orașului ----------

export type CityKind = 'outage' | 'announcement' | 'works' | 'investment' | 'event' | 'place';
export interface CityItem {
  id: string;
  kind: CityKind;
  utility: string | null;
  title: string;
  description: string | null;
  address: string | null;
  location: { lat: number; lng: number };
  radiusMeters: number | null;
  status: 'planned' | 'active' | 'done';
  startsAt: string;
  endsAt: string | null;
  updatedAt: string;
}

/** Punctele publice ale hărții orașului (în plan sau în desfășurare); [] dacă funcția e oprită. */
export async function getCityMap(slug: string): Promise<CityItem[]> {
  const res = await fetch(apiUrl(`/public/institutions/${slug}/city-map`), { cache: 'no-store' });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`API /city-map: ${res.status}`);
  return (await res.json()) as CityItem[];
}

export async function getCityItem(slug: string, id: string): Promise<CityItem | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const res = await fetch(apiUrl(`/public/institutions/${slug}/city-map/${id}`), {
    cache: 'no-store',
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`API /city-map/:id: ${res.status}`);
  return (await res.json()) as CityItem;
}

/** „Anunță-mă”: confirmarea sau renunțarea din linkul din email. */
export async function citySubscriptionAction(
  slug: string,
  kind: 'confirm' | 'leave',
  token: string,
): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{40,1000}$/.test(token)) return false;
  const res = await fetch(
    apiUrl(`/public/institutions/${slug}/city-map/subscriptions/${kind}/${token}`),
    { method: 'POST', cache: 'no-store' },
  );
  if (res.ok) return true;
  if (res.status === 404 || res.status === 400) return false;
  throw new Error(`API abonare hartă: ${res.status}`);
}

'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import type {
  AppointmentDesk,
  AppointmentException,
  AppointmentService,
  AppointmentSetup,
} from '../../../../lib/api.server';
import { useAdminAction } from '../../../../lib/admin-client';

// Chei pentru rândurile din formular (doar pentru React; nu au legătură cu securitatea).
let rowKey = 0;
const nextRowKey = () => ++rowKey;

const DURATIONS = [10, 15, 20, 30, 45, 60, 90];
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** 510 → „08:30”. */
export const toTime = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** „08:30” → 510 (null dacă e gol sau greșit). */
export function fromTime(v: FormDataEntryValue | null): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(String(v ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

type Tab = 'services' | 'desks' | 'hours' | 'messages' | 'privacy';

/**
 * Setări → Programări: servicii, ghișee, programul săptămânal și excepțiile pe dată, plus textul
 * emailurilor către cetățeni.
 */
export function AppointmentsAdmin({ setup }: { setup: AppointmentSetup }) {
  const t = useTranslations('appointmentsAdmin');
  const [tab, setTab] = useState<Tab>(setup.desks.length === 0 ? 'desks' : 'services');
  const tabs: Array<[Tab, string]> = [
    ['services', t('tabServices')],
    ['desks', t('tabDesks')],
    ['hours', t('tabHours')],
    ['messages', t('tabMessages')],
    ['privacy', t('tabPrivacy')],
  ];
  return (
    <div className="stack">
      <p className="muted">{t('intro')}</p>
      <div role="tablist" aria-label={t('tabsLabel')} className="chips">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className="chip"
            aria-current={tab === key ? 'page' : undefined}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'services' && <ServicesTab setup={setup} />}
      {tab === 'desks' && <DesksTab desks={setup.desks} />}
      {tab === 'hours' && <HoursTab setup={setup} />}
      {tab === 'messages' && <MessagesTab messages={setup.messages} />}
      {tab === 'privacy' && <PrivacyTab retentionDays={setup.retentionDays} />}
    </div>
  );
}

/* ---------- Servicii ---------- */

function ServicesTab({ setup }: { setup: AppointmentSetup }) {
  const t = useTranslations('appointmentsAdmin');
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  if (setup.desks.length === 0) return <Alert tone="info">{t('needDesks')}</Alert>;
  return (
    <div className="stack">
      {editing === 'new' ? (
        <ServiceForm setup={setup} onDone={() => setEditing(null)} />
      ) : (
        <div>
          <Button onClick={() => setEditing('new')}>{t('addService')}</Button>
        </div>
      )}
      {setup.services.length === 0 && editing !== 'new' && (
        <p className="muted">{t('noServices')}</p>
      )}
      <ul className="admin-list">
        {setup.services.map((s) =>
          editing === s.id ? (
            <li key={s.id} className="admin-item">
              <ServiceForm setup={setup} service={s} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li
              key={s.id}
              className={s.isActive ? 'admin-item' : 'admin-item admin-item--inactive'}
            >
              <div className="admin-item__row">
                <span>
                  <strong>{s.name}</strong>
                  <span className="row__meta">
                    {t('minutes', { count: s.durationMinutes })} ·{' '}
                    {s.deskIds
                      .map((id) => setup.desks.find((d) => d.id === id)?.name)
                      .filter(Boolean)
                      .join(', ') || t('noDesk')}
                    {s.requiresApproval && <> · {t('withApproval')}</>}
                    {!s.isActive && <> · {t('inactive')}</>}
                  </span>
                </span>
                <Button variant="secondary" onClick={() => setEditing(s.id)}>
                  {t('edit')}
                </Button>
              </div>
              <SlotsPreview serviceId={s.id} />
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

function ServiceForm({
  setup,
  service,
  onDone,
}: {
  setup: AppointmentSetup;
  service?: AppointmentService;
  onDone: () => void;
}) {
  const t = useTranslations('appointmentsAdmin');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      name: String(f.get('name') ?? ''),
      description: String(f.get('description') ?? ''),
      durationMinutes: Number(f.get('duration')),
      departmentId: String(f.get('department') ?? ''),
      bring: String(f.get('bring') ?? '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
      deskIds: f.getAll('desk').map(String),
      requiresApproval: f.get('approval') === 'on',
      isActive: f.get('active') === 'on',
    };
    const ok = service
      ? await run(`/admin/appointments/services/${service.id}`, 'PATCH', body)
      : await run('/admin/appointments/services', 'POST', body);
    if (ok) onDone();
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{service ? service.name : t('addService')}</h2>
      {error && <Alert tone="error">{error}</Alert>}
      <form method="post" className="admin-form" onSubmit={submit}>
        <TextField
          label={t('name')}
          hint={t('nameHint')}
          name="name"
          defaultValue={service?.name}
          required
          minLength={2}
          maxLength={120}
        />
        <TextField
          label={t('description')}
          hint={t('descriptionHint')}
          name="description"
          defaultValue={service?.description ?? ''}
          maxLength={200}
        />
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="ap-duration">
            {t('duration')}
          </label>
          <select
            id="ap-duration"
            name="duration"
            className="ui-field__input"
            defaultValue={service?.durationMinutes ?? 15}
          >
            {DURATIONS.map((d) => (
              <option key={d} value={d}>
                {t('minutes', { count: d })}
              </option>
            ))}
          </select>
        </div>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="ap-department">
            {t('department')}
          </label>
          <span id="ap-department-hint" className="ui-field__hint">
            {t('departmentHint')}
          </span>
          <select
            id="ap-department"
            aria-describedby="ap-department-hint"
            name="department"
            className="ui-field__input"
            defaultValue={service?.departmentId ?? setup.departments[0]?.id}
            required
          >
            {setup.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="ap-bring">
            {t('bring')}
          </label>
          <span id="ap-bring-hint" className="ui-field__hint">
            {t('bringHint')}
          </span>
          <textarea
            id="ap-bring"
            aria-describedby="ap-bring-hint"
            name="bring"
            rows={3}
            className="ui-field__input"
            defaultValue={service?.bring.join('\n') ?? ''}
          />
        </div>
        <fieldset className="ap-fieldset">
          <legend>{t('desks')}</legend>
          {setup.desks.map((d) => (
            <label key={d.id} className="ap-check">
              <input
                type="checkbox"
                name="desk"
                value={d.id}
                defaultChecked={service ? service.deskIds.includes(d.id) : setup.desks.length === 1}
              />
              {d.name}
              {!d.isActive && <span className="muted"> ({t('inactive')})</span>}
            </label>
          ))}
        </fieldset>
        <label className="ap-check">
          <input
            type="checkbox"
            name="approval"
            defaultChecked={service?.requiresApproval ?? false}
          />
          {t('approval')}
        </label>
        <label className="ap-check">
          <input type="checkbox" name="active" defaultChecked={service?.isActive ?? true} />
          {t('active')}
        </label>
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : ts('save')}
          </Button>
          <Button variant="secondary" onClick={onDone}>
            {ts('cancel')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** „Vezi orele libere”: câte ore libere are serviciul în următoarele 7 zile (ce vede cetățeanul). */
function SlotsPreview({ serviceId }: { serviceId: string }) {
  const t = useTranslations('appointmentsAdmin');
  const [days, setDays] = useState<Array<{ day: string; slots: unknown[] }> | null>(null);
  const [failed, setFailed] = useState(false);

  async function load() {
    setFailed(false);
    const res = await fetch(`/api/admin/appointments/services/${serviceId}/slots?days=7`, {
      credentials: 'same-origin',
    }).catch(() => null);
    if (res?.ok) setDays((await res.json()) as Array<{ day: string; slots: unknown[] }>);
    else setFailed(true);
  }

  const fmt = new Intl.DateTimeFormat('ro-RO', {
    weekday: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return (
    <div className="ap-preview">
      {days === null ? (
        <button type="button" className="link-button" onClick={() => void load()}>
          {t('preview')}
        </button>
      ) : (
        <ul className="ap-preview__days" aria-label={t('previewLabel')}>
          {days.map((d) => (
            <li key={d.day} className={d.slots.length ? 'ap-day' : 'ap-day ap-day--none'}>
              <span>{fmt.format(new Date(`${d.day}T12:00:00Z`))}</span>
              <strong>{d.slots.length}</strong>
            </li>
          ))}
        </ul>
      )}
      {failed && <p className="muted small">{t('previewFailed')}</p>}
    </div>
  );
}

/* ---------- Ghișee ---------- */

function DesksTab({ desks }: { desks: AppointmentDesk[] }) {
  const t = useTranslations('appointmentsAdmin');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [editing, setEditing] = useState<string | 'new' | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>, desk?: AppointmentDesk) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      name: String(f.get('name') ?? ''),
      location: String(f.get('location') ?? ''),
      isActive: f.get('active') === 'on',
    };
    const ok = desk
      ? await run(`/admin/appointments/desks/${desk.id}`, 'PATCH', body)
      : await run('/admin/appointments/desks', 'POST', body);
    if (ok) setEditing(null);
  }

  const form = (desk?: AppointmentDesk) => (
    <Card className="stack">
      <h2 className="admin-form__title">{desk ? desk.name : t('addDesk')}</h2>
      {error && <Alert tone="error">{error}</Alert>}
      <form method="post" className="admin-form" onSubmit={(e) => void submit(e, desk)}>
        <TextField
          label={t('deskName')}
          hint={t('deskNameHint')}
          name="name"
          defaultValue={desk?.name}
          required
          minLength={2}
          maxLength={80}
        />
        <TextField
          label={t('location')}
          hint={t('locationHint')}
          name="location"
          defaultValue={desk?.location ?? ''}
          maxLength={160}
        />
        <label className="ap-check">
          <input type="checkbox" name="active" defaultChecked={desk?.isActive ?? true} />
          {t('deskActive')}
        </label>
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : ts('save')}
          </Button>
          <Button variant="secondary" onClick={() => setEditing(null)}>
            {ts('cancel')}
          </Button>
        </div>
      </form>
    </Card>
  );

  return (
    <div className="stack">
      <p className="muted">{t('desksIntro')}</p>
      {editing === 'new' ? (
        form()
      ) : (
        <div>
          <Button onClick={() => setEditing('new')}>{t('addDesk')}</Button>
        </div>
      )}
      <ul className="admin-list">
        {desks.map((d) =>
          editing === d.id ? (
            <li key={d.id} className="admin-item">
              {form(d)}
            </li>
          ) : (
            <li
              key={d.id}
              className={d.isActive ? 'admin-item' : 'admin-item admin-item--inactive'}
            >
              <div className="admin-item__row">
                <span>
                  <strong>{d.name}</strong>
                  <span className="row__meta">
                    {d.location ?? t('noLocation')}
                    {!d.isActive && <> · {t('inactive')}</>}
                  </span>
                </span>
                <Button variant="secondary" onClick={() => setEditing(d.id)}>
                  {t('edit')}
                </Button>
              </div>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

/* ---------- Program și excepții ---------- */

function HoursTab({ setup }: { setup: AppointmentSetup }) {
  const t = useTranslations('appointmentsAdmin');
  const [deskId, setDeskId] = useState(setup.desks[0]?.id ?? '');
  if (setup.desks.length === 0) return <Alert tone="info">{t('needDesks')}</Alert>;
  const desk = setup.desks.find((d) => d.id === deskId) ?? setup.desks[0]!;
  return (
    <div className="ap-hours">
      <Card className="stack">
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="ap-desk">
            {t('hoursFor')}
          </label>
          <select
            id="ap-desk"
            className="ui-field__input"
            value={desk.id}
            onChange={(e) => setDeskId(e.target.value)}
          >
            {setup.desks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <WeekEditor
          key={desk.id}
          deskId={desk.id}
          initial={setup.hours.filter((h) => h.deskId === desk.id)}
        />
      </Card>
      <div className="stack">
        <HolidaysCard setup={setup} />
        <ExceptionsCard setup={setup} />
      </div>
    </div>
  );
}

/** Sărbătorile legale: ghișeele se închid singure (implicit), cu lista din următorul an. */
function HolidaysCard({ setup }: { setup: AppointmentSetup }) {
  const t = useTranslations('appointmentsAdmin');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [closed, setClosed] = useState(setup.holidaysClosed);
  const [saved, setSaved] = useState(false);
  const dateFmt = new Intl.DateTimeFormat('ro-RO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  // O sărbătoare cu „alt program” (pe toată primăria sau pe un ghișeu) se lucrează.
  const opened = new Set(setup.exceptions.filter((e) => e.kind === 'hours').map((e) => e.day));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    setSaved(await run('/admin/appointments/holidays', 'PUT', { holidaysClosed: closed }));
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('holidaysTitle')}</h2>
      <p className="muted">{t('holidaysIntro')}</p>
      {error && <Alert tone="error">{error}</Alert>}
      {saved && <Alert tone="info">{t('holidaysSaved')}</Alert>}
      <form method="post" className="admin-form" onSubmit={(e) => void submit(e)}>
        <label className="ap-check">
          <input
            type="checkbox"
            name="holidaysClosed"
            checked={closed}
            onChange={(e) => setClosed(e.target.checked)}
          />
          {t('holidaysClosed')}
        </label>
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : ts('save')}
          </Button>
        </div>
      </form>
      {setup.holidaysClosed && (
        <details>
          <summary>{t('holidaysList', { count: setup.holidays.length })}</summary>
          <ul className="admin-list">
            {setup.holidays.map((h) => (
              <li key={h.day} className="admin-item">
                <strong>{dateFmt.format(new Date(`${h.day}T12:00:00Z`))}</strong>
                <span className="row__meta">
                  {h.name} · {opened.has(h.day) ? t('holidayOpen') : t('closed')}
                </span>
              </li>
            ))}
          </ul>
          <p className="muted small">{t('holidaysOpenHint')}</p>
        </details>
      )}
    </Card>
  );
}

function WeekEditor({
  deskId,
  initial,
}: {
  deskId: string;
  initial: Array<{ weekday: number; startMinute: number; endMinute: number }>;
}) {
  const t = useTranslations('appointmentsAdmin');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [rows, setRows] = useState(initial.map((h) => ({ ...h, key: nextRowKey() })));
  const [saved, setSaved] = useState(false);

  const update = (key: number, field: 'startMinute' | 'endMinute', v: string) =>
    setRows((rs) =>
      rs.map((r) => (r.key === key ? { ...r, [field]: fromTime(v) ?? r[field] } : r)),
    );

  /** Programul de luni copiat pe toate zilele lucrătoare. */
  function copyMonday() {
    const monday = rows.filter((r) => r.weekday === 1);
    setRows([
      ...rows.filter((r) => r.weekday > 5),
      ...[1, 2, 3, 4, 5].flatMap((weekday) =>
        monday.map((m) => ({ ...m, weekday, key: nextRowKey() })),
      ),
    ]);
  }

  async function save() {
    setSaved(false);
    const ok = await run(`/admin/appointments/desks/${deskId}/hours`, 'PUT', {
      intervals: rows.map(({ weekday, startMinute, endMinute }) => ({
        weekday,
        startMinute,
        endMinute,
      })),
    });
    setSaved(ok);
  }

  return (
    <div className="stack">
      <h2 className="admin-form__title">{t('weekTitle')}</h2>
      {error && <Alert tone="error">{error}</Alert>}
      {saved && <Alert tone="info">{t('hoursSaved')}</Alert>}
      <ul className="ap-week">
        {WEEKDAYS.map((w) => {
          const day = rows
            .filter((r) => r.weekday === w)
            .sort((a, b) => a.startMinute - b.startMinute);
          return (
            <li key={w} className="ap-week__day">
              <strong className="ap-week__name">{t(`weekday${w}`)}</strong>
              <div className="ap-week__intervals">
                {day.length === 0 && <span className="muted">{t('closed')}</span>}
                {day.map((r) => (
                  <span key={r.key} className="ap-interval">
                    <label className="ui-visually-hidden" htmlFor={`s-${r.key}`}>
                      {t('from')}
                    </label>
                    <input
                      id={`s-${r.key}`}
                      type="time"
                      step={300}
                      className="ui-field__input ap-time"
                      value={toTime(r.startMinute)}
                      onChange={(e) => update(r.key, 'startMinute', e.target.value)}
                    />
                    –
                    <label className="ui-visually-hidden" htmlFor={`e-${r.key}`}>
                      {t('to')}
                    </label>
                    <input
                      id={`e-${r.key}`}
                      type="time"
                      step={300}
                      className="ui-field__input ap-time"
                      value={toTime(r.endMinute)}
                      onChange={(e) => update(r.key, 'endMinute', e.target.value)}
                    />
                    <button
                      type="button"
                      className="link-button"
                      aria-label={t('removeInterval', { day: t(`weekday${w}`) })}
                      onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <button
                type="button"
                className="link-button"
                onClick={() =>
                  setRows((rs) => [
                    ...rs,
                    {
                      weekday: w,
                      startMinute: 8 * 60 + 30,
                      endMinute: 12 * 60,
                      key: nextRowKey(),
                    },
                  ])
                }
              >
                {t('addInterval')}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="admin-form__actions">
        <Button onClick={() => void save()} disabled={busy}>
          {busy ? ts('saving') : t('saveHours')}
        </Button>
        <Button variant="secondary" onClick={copyMonday}>
          {t('copyMonday')}
        </Button>
      </div>
    </div>
  );
}

function ExceptionsCard({ setup }: { setup: AppointmentSetup }) {
  const t = useTranslations('appointmentsAdmin');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [kind, setKind] = useState<'closed' | 'hours'>('closed');
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = setup.exceptions.filter((e) => e.day >= today);
  const dateFmt = new Intl.DateTimeFormat('ro-RO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const ok = await run('/admin/appointments/exceptions', 'POST', {
      day: String(f.get('day') ?? ''),
      deskId: f.get('desk') ? String(f.get('desk')) : null,
      kind,
      startMinute: kind === 'hours' ? fromTime(f.get('start')) : null,
      endMinute: kind === 'hours' ? fromTime(f.get('end')) : null,
      note: String(f.get('note') ?? ''),
    });
    if (ok) form.reset();
  }

  const describe = (x: AppointmentException) =>
    `${x.kind === 'closed' ? t('closed') : `${toTime(x.startMinute!)}–${toTime(x.endMinute!)}`} · ${
      x.deskId ? (setup.desks.find((d) => d.id === x.deskId)?.name ?? '') : t('allDesks')
    }${x.note ? ` · ${x.note}` : ''}`;

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('exceptionsTitle')}</h2>
      <p className="muted">{t('exceptionsIntro')}</p>
      {error && <Alert tone="error">{error}</Alert>}
      {upcoming.length === 0 ? (
        <p className="muted">{t('noExceptions')}</p>
      ) : (
        <ul className="admin-list">
          {upcoming.map((x) => (
            <li key={x.id} className="admin-item">
              <div className="admin-item__row">
                <span>
                  <strong>{dateFmt.format(new Date(`${x.day}T12:00:00Z`))}</strong>
                  <span className="row__meta">{describe(x)}</span>
                </span>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void run(`/admin/appointments/exceptions/${x.id}`, 'DELETE')}
                >
                  {t('remove')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form method="post" className="admin-form" onSubmit={submit}>
        <TextField label={t('day')} name="day" type="date" min={today} required />
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="ap-ex-desk">
            {t('exceptionDesk')}
          </label>
          <select id="ap-ex-desk" name="desk" className="ui-field__input" defaultValue="">
            <option value="">{t('allDesks')}</option>
            {setup.desks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="ap-fieldset">
          <legend>{t('exceptionKind')}</legend>
          <label className="ap-check">
            <input
              type="radio"
              name="kind"
              checked={kind === 'closed'}
              onChange={() => setKind('closed')}
            />
            {t('kindClosed')}
          </label>
          <label className="ap-check">
            <input
              type="radio"
              name="kind"
              checked={kind === 'hours'}
              onChange={() => setKind('hours')}
            />
            {t('kindHours')}
          </label>
        </fieldset>
        {kind === 'hours' && (
          <div className="ap-interval">
            <TextField
              label={t('from')}
              name="start"
              type="time"
              step={300}
              defaultValue="08:30"
              required
            />
            <TextField
              label={t('to')}
              name="end"
              type="time"
              step={300}
              defaultValue="12:00"
              required
            />
          </div>
        )}
        <TextField label={t('note')} hint={t('noteHint')} name="note" maxLength={120} />
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : t('addException')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/* ---------- Textul emailurilor ---------- */

function MessagesTab({ messages }: { messages: AppointmentSetup['messages'] }) {
  const t = useTranslations('appointmentsAdmin');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [saved, setSaved] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    const f = new FormData(e.currentTarget);
    const ok = await run('/admin/appointments/messages', 'PUT', {
      greeting: String(f.get('greeting') ?? ''),
      contact: String(f.get('contact') ?? ''),
    });
    setSaved(ok);
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('messagesTitle')}</h2>
      <p className="muted">{t('messagesIntro')}</p>
      {error && <Alert tone="error">{error}</Alert>}
      {saved && <Alert tone="info">{t('messagesSaved')}</Alert>}
      <form method="post" className="admin-form" onSubmit={(e) => void submit(e)}>
        <TextField
          label={t('greeting')}
          hint={t('greetingHint')}
          name="greeting"
          defaultValue={messages.greeting ?? ''}
          maxLength={120}
        />
        <TextField
          label={t('contact')}
          hint={t('contactHint')}
          name="contact"
          defaultValue={messages.contact ?? ''}
          maxLength={200}
        />
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : ts('save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/* ---------- Date personale ---------- */

function PrivacyTab({ retentionDays }: { retentionDays: number }) {
  const t = useTranslations('appointmentsAdmin');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [saved, setSaved] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    const days = Number(new FormData(e.currentTarget).get('days'));
    setSaved(await run('/admin/appointments/retention', 'PUT', { retentionDays: days }));
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('privacyTitle')}</h2>
      <p className="muted">{t('privacyIntro')}</p>
      {error && <Alert tone="error">{error}</Alert>}
      {saved && <Alert tone="info">{t('retentionSaved')}</Alert>}
      <form method="post" className="admin-form" onSubmit={(e) => void submit(e)}>
        <TextField
          label={t('retentionDays')}
          hint={t('retentionHint')}
          name="days"
          type="number"
          inputMode="numeric"
          min={30}
          max={365}
          required
          defaultValue={retentionDays}
        />
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : ts('save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

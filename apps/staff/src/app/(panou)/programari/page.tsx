import { Alert, Card, StatusBadge } from '@sesizo/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getMe, getStaffAppointments, type StaffAppointments } from '../../../lib/api.server';
import { AppointmentActions } from './AppointmentActions';
import { BlockTime, UnblockButton } from './BlockTime';
import { NewAppointment } from './NewAppointment';
import { addDays, localDay, longDay, mondayOf, shortDay, statusTone, time } from './format';

type SearchParams = Promise<{ zi?: string; vedere?: string; ghiseu?: string; serviciu?: string }>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/;

/** Programările: ziua (implicit azi) sau săptămâna, cu filtre pe ghișeu și serviciu. */
export default async function AppointmentsPage({ searchParams }: { searchParams: SearchParams }) {
  const me = await getMe();
  if (!me?.institution.features.appointments) notFound();
  const sp = await searchParams;
  const today = localDay(new Date());
  const day = sp.zi && DAY.test(sp.zi) ? sp.zi : today;
  const week = sp.vedere === 'saptamana';
  const deskId = sp.ghiseu && UUID.test(sp.ghiseu) ? sp.ghiseu : undefined;
  const serviceId = sp.serviciu && UUID.test(sp.serviciu) ? sp.serviciu : undefined;
  const from = week ? mondayOf(day) : day;
  const result = await getStaffAppointments({ from, days: week ? 7 : 1, deskId, serviceId });
  if (!result.ok) notFound();
  const data = result.data;
  const t = await getTranslations('appointments');

  const link = (over: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const merged = {
      zi: day,
      vedere: week ? 'saptamana' : undefined,
      ghiseu: deskId,
      serviciu: serviceId,
      ...over,
    };
    for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
    return `/programari?${q}`;
  };
  const step = week ? 7 : 1;

  return (
    <div className="stack appointments-page">
      <header className="page-header">
        <h1>{t('title')}</h1>
      </header>

      {data.scope === 'none' && <Alert tone="info">{t('noDepartment')}</Alert>}

      {data.services.some((s) => s.isActive) && (
        <NewAppointment
          services={data.services.filter((s) => s.isActive)}
          day={day < today ? today : day}
        />
      )}

      <nav className="cal-toolbar" aria-label={t('navLabel')}>
        <div className="chips">
          <Link className="chip" href={link({ zi: addDays(day, -step) })}>
            {week ? t('prevWeek') : t('prevDay')}
          </Link>
          <Link
            className="chip"
            href={link({ zi: today })}
            aria-current={day === today ? 'page' : undefined}
          >
            {t('today')}
          </Link>
          <Link className="chip" href={link({ zi: addDays(day, step) })}>
            {week ? t('nextWeek') : t('nextDay')}
          </Link>
        </div>
        <div className="chips">
          <Link
            className="chip"
            href={link({ vedere: undefined })}
            aria-current={!week ? 'page' : undefined}
          >
            {t('viewDay')}
          </Link>
          <Link
            className="chip"
            href={link({ vedere: 'saptamana' })}
            aria-current={week ? 'page' : undefined}
          >
            {t('viewWeek')}
          </Link>
          <Link className="chip" href="/programari/statistici">
            {t('viewStats')}
          </Link>
          {!week && (
            <Link
              className="chip"
              href={`/programari/tipar?${new URLSearchParams({
                zi: day,
                ...(deskId ? { ghiseu: deskId } : {}),
                ...(serviceId ? { serviciu: serviceId } : {}),
              })}`}
            >
              {t('printDay')}
            </Link>
          )}
        </div>
      </nav>

      {/* Filtre (fără date personale în adresă). */}
      <form method="get" className="cal-filters">
        <input type="hidden" name="zi" value={day} />
        {week && <input type="hidden" name="vedere" value="saptamana" />}
        <label>
          {t('desk')}
          <select name="ghiseu" defaultValue={deskId ?? ''}>
            <option value="">{t('allDesks')}</option>
            {data.desks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('service')}
          <select name="serviciu" defaultValue={serviceId ?? ''}>
            <option value="">{t('allServices')}</option>
            {data.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="ui-button ui-button--secondary">
          {t('filter')}
        </button>
      </form>

      {week ? (
        <WeekView data={data} from={from} today={today} link={link} />
      ) : (
        <DayView data={data} day={day} today={today} />
      )}

      {data.scope !== 'none' && data.desks.length > 0 && <BlockTime desks={data.desks} day={day} />}
    </div>
  );
}

async function DayView({
  data,
  day,
  today,
}: {
  data: StaffAppointments;
  day: string;
  today: string;
}) {
  const t = await getTranslations('appointments');
  const services = new Map(data.services.map((s) => [s.id, s]));
  const desks = new Map(data.desks.map((d) => [d.id, d.name]));
  const active = data.appointments.filter(
    (a) => !a.status.startsWith('cancelled') && a.status !== 'no_show',
  );
  const closed = data.appointments.filter((a) => !active.includes(a));

  return (
    <section className="stack" aria-labelledby="ziua">
      <h2 id="ziua">
        {day === today ? t('todayHeading', { day: longDay(day) }) : longDay(day)}{' '}
        <span className="muted">· {t('count', { count: active.length })}</span>
      </h2>
      {data.blocks.length > 0 && (
        <ul className="cal-blocks" aria-label={t('blocksLabel')}>
          {data.blocks.map((b) => (
            <li key={b.id} className="cal-block">
              <span>
                <strong>
                  {time(b.startsAt)}–{time(b.endsAt)}
                </strong>{' '}
                · {desks.get(b.deskId)} · {t('blocked')}
                {b.reason && <> · {b.reason}</>}
              </span>
              <UnblockButton id={b.id} />
            </li>
          ))}
        </ul>
      )}
      {active.length === 0 && <p className="muted">{t('emptyDay')}</p>}
      <ol className="cal-list">
        {[...active, ...closed].map((a) => {
          const service = services.get(a.serviceId);
          return (
            <li key={a.id}>
              <Card className="cal-item">
                <div className="cal-item__time">
                  <strong>{time(a.startsAt)}</strong>
                  <span className="muted small">{time(a.endsAt)}</span>
                </div>
                <div className="cal-item__body stack">
                  <div className="cal-item__head">
                    <h3>{a.name ?? t('removedData')}</h3>
                    <StatusBadge
                      tone={statusTone(a.status, Boolean(a.checkedInAt))}
                      label={
                        a.checkedInAt && a.status === 'confirmed'
                          ? t('arrived')
                          : t(`status_${a.status}`)
                      }
                    />
                  </div>
                  <p className="small">
                    {service?.name} · {desks.get(a.deskId)} ·{' '}
                    <span className="muted">{a.code}</span>
                  </p>
                  {(a.phone || a.email) && (
                    <p className="small">
                      {a.phone && <a href={`tel:${a.phone.replace(/\s/g, '')}`}>{a.phone}</a>}
                      {a.phone && a.email && ' · '}
                      {a.email && <a href={`mailto:${a.email}`}>{a.email}</a>}
                    </p>
                  )}
                  {a.note && (
                    <p className="small cal-item__note">
                      <span className="muted">{t('note')}:</span> {a.note}
                    </p>
                  )}
                  {a.staffMessage && (
                    <p className="small">
                      <span className="muted">{t('staffMessage')}:</span> {a.staffMessage}
                    </p>
                  )}
                  <AppointmentActions appointment={a} />
                </div>
              </Card>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

async function WeekView({
  data,
  from,
  today,
  link,
}: {
  data: StaffAppointments;
  from: string;
  today: string;
  link: (over: Record<string, string | undefined>) => string;
}) {
  const t = await getTranslations('appointments');
  const services = new Map(data.services.map((s) => [s.id, s.name]));
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  return (
    <section aria-labelledby="saptamana">
      <h2 id="saptamana" className="ui-visually-hidden">
        {t('weekHeading', { from: shortDay(days[0]!), to: shortDay(days[6]!) })}
      </h2>
      <ol className="cal-week">
        {days.map((d) => {
          const items = data.appointments.filter(
            (a) => localDay(a.startsAt) === d && !a.status.startsWith('cancelled'),
          );
          return (
            <li key={d} className="cal-week__day" aria-current={d === today ? 'date' : undefined}>
              <h3>
                <Link href={link({ zi: d, vedere: undefined })}>{shortDay(d)}</Link>
              </h3>
              <p className="muted small">{t('count', { count: items.length })}</p>
              <ul className="cal-week__items">
                {items.map((a) => (
                  <li key={a.id} className={`cal-week__item cal-week__item--${a.status}`}>
                    <strong>{time(a.startsAt)}</strong> {a.name ?? '—'}
                    <span className="muted small"> · {services.get(a.serviceId)}</span>
                    {a.status === 'awaiting_approval' && (
                      <span className="small"> · {t('status_awaiting_approval')}</span>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

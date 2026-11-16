import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getMe, getStaffAppointments } from '../../../../lib/api.server';
import { localDay, longDay, time } from '../format';
import { PrintButton } from './PrintButton';

type SearchParams = Promise<{ zi?: string; ghiseu?: string; serviciu?: string }>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/;

/**
 * Lista zilei, de tipărit pentru ghișeu: ora, numele, serviciul, ghișeul, telefonul și nota.
 * Doar programările care încă se țin (fără cele anulate sau la care nu s-a venit).
 */
export default async function PrintDayPage({ searchParams }: { searchParams: SearchParams }) {
  const me = await getMe();
  if (!me?.institution.features.appointments) notFound();
  const sp = await searchParams;
  const day = sp.zi && DAY.test(sp.zi) ? sp.zi : localDay(new Date());
  const deskId = sp.ghiseu && UUID.test(sp.ghiseu) ? sp.ghiseu : undefined;
  const serviceId = sp.serviciu && UUID.test(sp.serviciu) ? sp.serviciu : undefined;
  const result = await getStaffAppointments({ from: day, days: 1, deskId, serviceId });
  if (!result.ok) notFound();
  const data = result.data;
  const t = await getTranslations('appointmentsPrint');
  const ta = await getTranslations('appointments');
  const services = new Map(data.services.map((s) => [s.id, s.name]));
  const desks = new Map(data.desks.map((d) => [d.id, d.name]));
  const rows = data.appointments.filter(
    (a) => !a.status.startsWith('cancelled') && a.status !== 'no_show',
  );
  const filters = [
    deskId ? desks.get(deskId) : ta('allDesks'),
    serviceId ? services.get(serviceId) : ta('allServices'),
  ].join(' · ');
  const back = new URLSearchParams({ zi: day });
  if (deskId) back.set('ghiseu', deskId);
  if (serviceId) back.set('serviciu', serviceId);

  return (
    <div className="stack print-page">
      <div className="print-page__actions no-print">
        <Link href={`/programari?${back}`} className="ui-button ui-button--secondary">
          {t('back')}
        </Link>
        <PrintButton label={t('print')} />
      </div>
      <header className="print-page__header">
        <p className="muted">{me.institution.name}</p>
        <h1>{t('title', { day: longDay(day) })}</h1>
        <p className="muted small">
          {filters} · {ta('count', { count: rows.length })}
        </p>
      </header>
      {rows.length === 0 ? (
        <p>{ta('emptyDay')}</p>
      ) : (
        <table className="print-table">
          <thead>
            <tr>
              <th scope="col">{t('time')}</th>
              <th scope="col">{t('name')}</th>
              <th scope="col">{t('service')}</th>
              <th scope="col">{t('desk')}</th>
              <th scope="col">{t('phone')}</th>
              <th scope="col">{t('note')}</th>
              <th scope="col">{t('arrived')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td>
                  {time(a.startsAt)}–{time(a.endsAt)}
                </td>
                <td>
                  {a.name ?? ta('removedData')}
                  <span className="muted small print-table__code">{a.code}</span>
                  {a.status !== 'confirmed' && (
                    <span className="small"> · {ta(`status_${a.status}`)}</span>
                  )}
                </td>
                <td>{services.get(a.serviceId)}</td>
                <td>{desks.get(a.deskId)}</td>
                <td>{a.phone ?? '—'}</td>
                <td>{a.note ?? ''}</td>
                {/* Căsuță de bifat cu pixul. */}
                <td aria-label={a.checkedInAt ? ta('arrived') : undefined}>
                  {a.checkedInAt ? '✓' : '☐'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small print-page__footer">{t('privacy')}</p>
    </div>
  );
}

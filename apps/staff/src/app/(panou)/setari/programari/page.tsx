import { notFound } from 'next/navigation';
import { getAppointmentSetup, getMe } from '../../../../lib/api.server';
import { AppointmentsAdmin } from './AppointmentsAdmin';

/** Setări → Programări (doar cu funcția pornită de proprietarul platformei). */
export default async function AppointmentsSettingsPage() {
  const me = await getMe();
  if (!me?.institution.features.appointments) notFound();
  const setup = await getAppointmentSetup();
  if (!setup.ok) notFound();
  return <AppointmentsAdmin setup={setup.data} />;
}

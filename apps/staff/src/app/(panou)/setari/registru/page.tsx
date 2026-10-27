import { notFound } from 'next/navigation';
import { getAdminRegistry } from '../../../../lib/api.server';
import { RegistryAdmin } from '../RegistryAdmin';

export default async function RegistrySettingsPage() {
  const registry = await getAdminRegistry();
  // Funcția oprită de platformă (sau altă eroare): pagina nu există.
  if (!registry.ok) notFound();
  return <RegistryAdmin registry={registry.data} />;
}

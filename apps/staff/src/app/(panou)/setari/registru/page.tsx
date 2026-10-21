import { getAdminRegistry } from '../../../../lib/api.server';
import { RegistryAdmin } from '../RegistryAdmin';

export default async function RegistrySettingsPage() {
  const registry = await getAdminRegistry();
  if (!registry.ok) return null;
  return <RegistryAdmin registry={registry.data} />;
}

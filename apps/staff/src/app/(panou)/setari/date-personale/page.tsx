import { getAdminPrivacy } from '../../../../lib/api.server';
import { CitizenRequest, PrivacySettingsForm } from '../PrivacyAdmin';

export default async function PrivacySettingsPage() {
  const settings = await getAdminPrivacy();
  if (!settings.ok) return null;
  return (
    <div className="stack">
      <PrivacySettingsForm settings={settings.data} />
      <CitizenRequest />
    </div>
  );
}

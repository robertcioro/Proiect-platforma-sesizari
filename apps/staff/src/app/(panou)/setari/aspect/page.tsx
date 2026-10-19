import { getAdminBranding } from '../../../../lib/api.server';
import { ColorAdmin } from '../BrandingAdmin';

export default async function BrandingSettingsPage() {
  const branding = await getAdminBranding();
  if (!branding.ok) return null;
  return (
    <div className="stack">
      <ColorAdmin
        actionColor={branding.data.actionColor}
        defaultColor={branding.data.defaultColor}
      />
    </div>
  );
}

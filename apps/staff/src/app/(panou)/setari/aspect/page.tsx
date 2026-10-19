import { getAdminBranding, getMe } from '../../../../lib/api.server';
import { ColorAdmin, LogoAdmin } from '../BrandingAdmin';

export default async function BrandingSettingsPage() {
  const [branding, me] = await Promise.all([getAdminBranding(), getMe()]);
  if (!branding.ok || !me) return null;
  return (
    <div className="stack">
      <ColorAdmin
        actionColor={branding.data.actionColor}
        defaultColor={branding.data.defaultColor}
      />
      <LogoAdmin
        slug={me.institution.slug}
        institutionName={me.institution.name}
        logo={branding.data.logo}
      />
    </div>
  );
}

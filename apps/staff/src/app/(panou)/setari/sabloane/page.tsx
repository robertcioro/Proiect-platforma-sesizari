import { getAdminTemplates } from '../../../../lib/api.server';
import { TemplatesAdmin } from '../ConfigAdmin';

export default async function TemplatesSettingsPage() {
  const result = await getAdminTemplates();
  return <TemplatesAdmin templates={result.ok ? result.data : []} />;
}

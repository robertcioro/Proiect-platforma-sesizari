import { getAdminDepartments } from '../../../../lib/api.server';
import { DepartmentsAdmin } from '../ConfigAdmin';

export default async function DepartmentsSettingsPage() {
  const result = await getAdminDepartments();
  return <DepartmentsAdmin departments={result.ok ? result.data : []} />;
}

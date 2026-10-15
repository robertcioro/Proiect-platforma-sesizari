import { getAdminDepartments, getAdminUsers } from '../../../lib/api.server';
import { UsersAdmin } from './UsersAdmin';

export default async function UsersSettingsPage() {
  const [users, departments] = await Promise.all([getAdminUsers(), getAdminDepartments()]);
  return (
    <UsersAdmin
      users={users.ok ? users.data : []}
      departments={departments.ok ? departments.data.map((d) => ({ id: d.id, name: d.name })) : []}
    />
  );
}

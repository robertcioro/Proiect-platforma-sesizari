import { getAdminDepartments, getAdminUsers, getMe } from '../../../lib/api.server';
import { UsersAdmin } from './UsersAdmin';

export default async function UsersSettingsPage() {
  const [users, departments, me] = await Promise.all([
    getAdminUsers(),
    getAdminDepartments(),
    getMe(),
  ]);
  return (
    <UsersAdmin
      users={users.ok ? users.data : []}
      departments={departments.ok ? departments.data.map((d) => ({ id: d.id, name: d.name })) : []}
      fieldTeam={me?.institution.features.fieldTeam !== false}
    />
  );
}

import { getAdminCategories, getAdminDepartments } from '../../../../lib/api.server';
import { CategoriesAdmin } from '../ConfigAdmin';

export default async function CategoriesSettingsPage() {
  const [categories, departments] = await Promise.all([
    getAdminCategories(),
    getAdminDepartments(),
  ]);
  return (
    <CategoriesAdmin
      categories={categories.ok ? categories.data : []}
      departments={departments.ok ? departments.data.map((d) => ({ id: d.id, name: d.name })) : []}
    />
  );
}

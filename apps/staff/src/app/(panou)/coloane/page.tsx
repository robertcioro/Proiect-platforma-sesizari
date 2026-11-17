import { Card } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { getMe, getReports } from '../../../lib/api.server';
import { daysUntil, reportTitle } from '../../../lib/format';
import { Board, type BoardCard } from './Board';
import { COLUMNS } from './columns';

/** Vederea pe coloane a sesizărilor deschise (Noi → Validate → În lucru → Rezolvate). */
export default async function BoardPage() {
  const role = (await getMe())?.role;
  if (role === 'field_worker') redirect('/teren');
  if (role === 'super_admin') redirect('/platforma');
  const t = await getTranslations('board');
  const tr = await getTranslations('reports');
  const list = await getReports('all', undefined);
  if (!list.ok) {
    return (
      <Card>
        <p>{tr('fieldWorkerNotice')}</p>
      </Card>
    );
  }
  const shown = new Set<string>(COLUMNS.flatMap((c) => [...c.statuses]));
  const cards: BoardCard[] = list.data
    .filter((r) => shown.has(r.status) && !r.unconfirmed)
    .map((r) => ({
      id: r.id,
      code: r.code,
      title: reportTitle(r.description, r.category.name, r.title),
      where: r.address ?? r.category.name,
      status: r.status,
      overdue: r.isOverdue,
      dueLabel: r.isOverdue
        ? tr('overdueShort')
        : tr('daysLeft', { days: Math.max(0, daysUntil(r.dueAt)) }),
    }));

  return (
    <div className="board-page">
      <header className="page-header">
        <h1>{t('title')}</h1>
        <nav className="view-switch" aria-label={t('viewLabel')}>
          <Link href="/" className="view-switch__item">
            {t('viewList')}
          </Link>
          <Link href="/harta" className="view-switch__item">
            {t('viewMap')}
          </Link>
          <span className="view-switch__item" aria-current="page">
            {t('viewColumns')}
          </span>
        </nav>
      </header>
      <p className="muted">{t('intro')}</p>
      <Board cards={cards} />
    </div>
  );
}

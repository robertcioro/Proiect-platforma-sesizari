import { Card, StatusBadge } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getFieldTasks } from '../../../lib/api.server';
import { navigationUrl, statusTone } from '../../../lib/format';
import { FieldModeToggle } from './FieldModeToggle';

type SearchParams = Promise<{ lista?: string }>;

const TZ = 'Europe/Bucharest';
const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

export default async function FieldTasksPage({ searchParams }: { searchParams: SearchParams }) {
  const { lista } = await searchParams;
  const scope = lista === 'echipa' ? 'team' : 'mine';
  const t = await getTranslations('field');
  const ts = await getTranslations('statuses');
  const result = await getFieldTasks(scope);

  if (!result.ok) {
    return (
      <div className="field stack">
        <h1>{t('title')}</h1>
        <Card>
          <p>{t('errors.unknown')}</p>
        </Card>
      </div>
    );
  }
  const { counts, hasTeam, items } = result.data;

  return (
    <div className="field stack">
      <h1>{t('title')}</h1>
      <FieldModeToggle />
      <nav aria-label={t('tabsLabel')} className="field-tabs">
        <Link
          href="/teren"
          className="field-tab"
          aria-current={scope === 'mine' ? 'page' : undefined}
        >
          {t('mine', { count: counts.mine })}
        </Link>
        <Link
          href="/teren?lista=echipa"
          className="field-tab"
          aria-current={scope === 'team' ? 'page' : undefined}
        >
          {t('team', { count: counts.team })}
        </Link>
      </nav>

      {scope === 'team' && !hasTeam ? (
        <Card>
          <p>{t('noTeam')}</p>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <p className="muted">{scope === 'mine' ? t('emptyMine') : t('emptyTeam')}</p>
        </Card>
      ) : (
        <ul className="field-list">
          {items.map((task) => (
            <li key={task.id}>
              <Card className="field-card">
                <div className="field-card__head">
                  <h2 className="field-card__title">
                    <Link href={`/teren/${task.id}`} className="field-card__link">
                      {task.title}
                    </Link>
                  </h2>
                  <StatusBadge tone={statusTone(task.status)} label={ts(task.status)} />
                </div>
                <p className="muted field-card__meta">
                  {task.code} · {task.category}
                  {task.address ? ` · ${task.address}` : ''}
                </p>
                <p className={task.isOverdue ? 'field-card__due due--overdue' : 'field-card__due'}>
                  {task.isOverdue
                    ? t('overdue', { date: dateTime(task.dueAt) })
                    : t('due', { date: dateTime(task.dueAt) })}
                </p>
                <div className="field-card__actions">
                  <a
                    className="ui-button ui-button--secondary"
                    href={navigationUrl(task.location.lat, task.location.lng)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('navigate')}
                  </a>
                  <Link href={`/teren/${task.id}`} className="ui-button ui-button--primary">
                    {t('open')}
                  </Link>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

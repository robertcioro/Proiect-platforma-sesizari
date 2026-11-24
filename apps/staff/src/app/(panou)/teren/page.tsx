import { Card, StatusBadge } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getFieldTasks, getMe } from '../../../lib/api.server';
import { navigationUrl, statusTone } from '../../../lib/format';
import { FieldMap } from './FieldMap';
import { GettingStarted } from '../GettingStarted';
import { FieldModeToggle } from './FieldModeToggle';

type SearchParams = Promise<{ lista?: string; vedere?: string }>;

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
  const { lista, vedere } = await searchParams;
  const scope = lista === 'echipa' ? 'team' : 'mine';
  const onMap = vedere === 'harta';
  const link = (over: { lista?: string; vedere?: string }) => {
    const q = new URLSearchParams();
    const l = 'lista' in over ? over.lista : scope === 'team' ? 'echipa' : undefined;
    const v = 'vedere' in over ? over.vedere : onMap ? 'harta' : undefined;
    if (l) q.set('lista', l);
    if (v) q.set('vedere', v);
    const s = q.toString();
    return s ? `/teren?${s}` : '/teren';
  };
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
      {/* Titlul și „Mod teren” pe același rând: lucrările încep imediat dedesubt. */}
      <div className="field__head">
        <h1>{t('title')}</h1>
        <FieldModeToggle />
      </div>
      <GettingStarted role="field_worker" />
      <nav aria-label={t('tabsLabel')} className="field-tabs">
        <Link
          href={link({ lista: undefined })}
          className="field-tab"
          aria-current={scope === 'mine' ? 'page' : undefined}
        >
          {t('mine', { count: counts.mine })}
        </Link>
        <Link
          href={link({ lista: 'echipa' })}
          className="field-tab"
          aria-current={scope === 'team' ? 'page' : undefined}
        >
          {t('team', { count: counts.team })}
        </Link>
      </nav>

      <nav className="view-switch" aria-label={t('viewLabel')}>
        <Link
          href={link({ vedere: undefined })}
          className="view-switch__item"
          aria-current={!onMap ? 'page' : undefined}
        >
          {t('viewList')}
        </Link>
        <Link
          href={link({ vedere: 'harta' })}
          className="view-switch__item"
          aria-current={onMap ? 'page' : undefined}
        >
          {t('viewMap')}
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
      ) : onMap ? (
        <FieldMap
          tasks={items}
          center={(await getMe())?.institution.map ?? { lat: 45.9432, lng: 24.9668, zoom: 7 }}
        />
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

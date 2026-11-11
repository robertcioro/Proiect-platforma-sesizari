import { FieldModeToggle } from '../FieldModeToggle';
import { Card, StatusBadge } from '@sesizo/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getFieldTask } from '../../../../lib/api.server';
import { formatDateTime, navigationUrl, statusTone } from '../../../../lib/format';
import { DetailMap } from '../../DetailMap';
import { FieldActions } from './FieldActions';

type Props = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function FieldTaskPage({ params }: Props) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const result = await getFieldTask(id);
  if (!result.ok) notFound();
  const task = result.data;
  const t = await getTranslations('field');
  const ts = await getTranslations('statuses');

  const photoLabel = {
    citizen: t('citizenPhoto'),
    before: t('beforePhoto'),
    after: t('afterPhoto'),
  };

  return (
    <div className="field stack">
      <FieldModeToggle />
      <Link href="/teren" className="change-link">
        ← {t('back')}
      </Link>
      <div className="field-card__head">
        <h1 className="field-detail__title">{task.title}</h1>
        <StatusBadge tone={statusTone(task.status)} label={ts(task.status)} />
      </div>
      <p className="muted">
        {task.code} · {task.category}
      </p>
      <p className={task.isOverdue ? 'due--overdue' : undefined}>
        {task.isOverdue
          ? t('overdue', { date: formatDateTime(task.dueAt) })
          : t('due', { date: formatDateTime(task.dueAt) })}
      </p>

      <Card className="stack">
        <DetailMap lat={task.location.lat} lng={task.location.lng} label={task.title} />
        <a
          className="ui-button ui-button--secondary ui-button--large ui-button--block"
          href={navigationUrl(task.location.lat, task.location.lng)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('navigate')}
        </a>
        {task.address && (
          <p>
            <strong>{t('address')}:</strong> {task.address}
          </p>
        )}
        <p>
          <strong>{t('description')}:</strong>{' '}
          {task.description ?? <span className="muted">{t('noDescription')}</span>}
        </p>
      </Card>

      <Card className="stack">
        <h2 className="field-section__title">{t('photos')}</h2>
        {task.attachments.length === 0 ? (
          <p className="muted">{t('noPhotos')}</p>
        ) : (
          <ul className="field-photos">
            {task.attachments.map((a) => (
              <li key={a.id}>
                <figure>
                  {/* Pozele vin prin /api, cu sesiunea executantului. */}
                  <img
                    src={`/api/field/tasks/${task.id}/attachments/${a.id}`}
                    alt={photoLabel[a.kind]}
                    className="field-photo"
                  />
                  <figcaption>{photoLabel[a.kind]}</figcaption>
                </figure>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <FieldActions
        key={`${task.id}-${task.status}-${task.attachments.length}`}
        taskId={task.id}
        status={task.status}
        isMine={task.isMine}
        canClaim={task.canClaim}
        hasAfterPhoto={task.attachments.some((a) => a.kind === 'after')}
      />

      {task.notes.length > 0 && (
        <Card className="stack">
          <h2 className="field-section__title">{t('notes')}</h2>
          <ul className="field-notes">
            {task.notes.map((n, i) => (
              <li key={i}>
                <p>{n.text}</p>
                <p className="muted">
                  {n.author ?? '—'} · {formatDateTime(n.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

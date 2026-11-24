'use client';

import type { ReportStatus } from '@sesizo/shared';
import { Alert, Button, TextField } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';

interface Item {
  id: string;
  name: string;
}

interface Props {
  reportId: string;
  status: ReportStatus;
  title: string | null;
  suggestedDepartmentId: string | null;
  currentDepartmentId: string | null;
  currentAssigneeId: string | null;
  departments: Item[];
  staff: Item[];
  templates: Array<{ id: string; title: string; body: string }>;
  /** Redirecționarea poate fi oprită de proprietarul platformei. */
  canRedirect: boolean;
}

type Mode = null | 'assign' | 'reject' | 'redirect' | 'resolve';
type ErrorKey =
  | 'stale'
  | 'invalid_transition'
  | 'reasonRequired'
  | 'redirectToRequired'
  | 'departmentRequired'
  | 'unknown';

/** Butoanele de lucru ale operatorului, în funcție de statusul sesizării. */
export function ReportActions(props: Props) {
  const t = useTranslations('actions');
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(
    props.status === 'new' || props.status === 'validated' ? 'assign' : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/reports/${props.reportId}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ ...body, expectedStatus: props.status }),
      });
      if (res.ok) {
        setMode(null);
        router.refresh();
        return;
      }
      const code = (await res.json().catch(() => ({}))) as { code?: string };
      const key: ErrorKey =
        code.code === 'stale' || code.code === 'invalid_transition' ? code.code : 'unknown';
      setError(key);
      // Datele s-au schimbat între timp: le reîncărcăm, ca operatorul să vadă situația reală.
      if (key === 'stale') router.refresh();
    } catch {
      setError('unknown');
    } finally {
      setBusy(false);
      requestAnimationFrame(() => errorRef.current?.focus());
    }
  }

  const errorBox = error && (
    <div ref={errorRef} tabIndex={-1}>
      <Alert tone="error">{t(`errors.${error}`)}</Alert>
    </div>
  );

  if (props.status === 'closed') {
    return <p className="muted">{t('closedInfo')}</p>;
  }

  const canAssign = ['new', 'validated', 'assigned', 'in_progress'].includes(props.status);
  const canRejectOrRedirect = props.status === 'new' || props.status === 'validated';

  return (
    <section className="actions stack" aria-labelledby="actiuni-titlu">
      <h3 id="actiuni-titlu" className="actions__title">
        {t('heading')}
      </h3>
      <p className="actions__next">{t(`next_${props.status}`)}</p>
      {errorBox}

      {mode === 'assign' && canAssign && (
        <AssignForm
          {...props}
          busy={busy}
          onCancel={() => setMode(null)}
          onSubmit={send}
          onInvalid={setError}
        />
      )}
      {mode === 'reject' && (
        <MessageForm
          kind="reject"
          templates={props.templates}
          busy={busy}
          onCancel={() => setMode(null)}
          onInvalid={setError}
          onSubmit={(v) => send({ type: 'reject', publicNote: v.message, note: v.note })}
        />
      )}
      {mode === 'redirect' && (
        <MessageForm
          kind="redirect"
          templates={props.templates}
          busy={busy}
          onCancel={() => setMode(null)}
          onInvalid={setError}
          onSubmit={(v) =>
            send({
              type: 'redirect',
              redirectTo: v.redirectTo,
              publicNote: v.message,
              note: v.note,
            })
          }
        />
      )}
      {mode === 'resolve' && (
        <MessageForm
          kind="resolve"
          templates={props.templates}
          busy={busy}
          onCancel={() => setMode(null)}
          onInvalid={setError}
          onSubmit={(v) => send({ type: 'resolve', publicNote: v.message, note: v.note })}
        />
      )}

      {mode === null && (
        <div className="actions__buttons">
          {props.status === 'assigned' && (
            <Button block disabled={busy} onClick={() => send({ type: 'start' })}>
              {t('start')}
            </Button>
          )}
          {(props.status === 'assigned' || props.status === 'in_progress') && (
            <Button
              block
              variant={props.status === 'in_progress' ? 'primary' : 'secondary'}
              disabled={busy}
              onClick={() => setMode('resolve')}
            >
              {t('resolve')}
            </Button>
          )}
          {props.status === 'resolved' && (
            <>
              <Button block disabled={busy} onClick={() => send({ type: 'close' })}>
                {t('close')}
              </Button>
              <Button
                block
                variant="secondary"
                disabled={busy}
                onClick={() => send({ type: 'reopen' })}
              >
                {t('reopen')}
              </Button>
            </>
          )}
          {(props.status === 'rejected' || props.status === 'redirected') && (
            <Button block disabled={busy} onClick={() => send({ type: 'close' })}>
              {t('close')}
            </Button>
          )}
          {canAssign && (
            <Button block variant="secondary" disabled={busy} onClick={() => setMode('assign')}>
              {props.status === 'new' || props.status === 'validated'
                ? t('validateAndAssign')
                : t('reassign')}
            </Button>
          )}
        </div>
      )}

      {canRejectOrRedirect && mode !== 'reject' && mode !== 'redirect' && (
        <div className="actions__secondary">
          {props.canRedirect && (
            <Button variant="secondary" disabled={busy} onClick={() => setMode('redirect')}>
              {t('redirect')}
            </Button>
          )}
          <Button variant="danger" disabled={busy} onClick={() => setMode('reject')}>
            {t('reject')}
          </Button>
        </div>
      )}
    </section>
  );
}

function AssignForm(
  props: Props & {
    busy: boolean;
    onCancel: () => void;
    onSubmit: (body: Record<string, unknown>) => void;
    onInvalid: (e: ErrorKey) => void;
  },
) {
  const t = useTranslations('actions');
  const id = useId();
  const isNew = props.status === 'new' || props.status === 'validated';
  const defaultDepartment = props.currentDepartmentId ?? props.suggestedDepartmentId ?? '';

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const departmentId = String(f.get('departmentId') ?? '');
    if (!departmentId) {
      props.onInvalid('departmentRequired');
      return;
    }
    props.onSubmit({
      type: 'assign',
      departmentId,
      assigneeId: String(f.get('assigneeId') ?? ''),
      title: String(f.get('title') ?? ''),
      note: String(f.get('note') ?? ''),
    });
  }

  return (
    <form method="post" className="stack" onSubmit={onSubmit} noValidate>
      <div className="ui-field">
        <label htmlFor={`${id}-dep`} className="ui-field__label">
          {t('department')}
        </label>
        <select
          id={`${id}-dep`}
          name="departmentId"
          defaultValue={defaultDepartment}
          className="ui-field__input"
        >
          {!defaultDepartment && <option value="">—</option>}
          {props.departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.id === props.suggestedDepartmentId ? t('suggested', { name: d.name }) : d.name}
            </option>
          ))}
        </select>
      </div>
      <div className="ui-field">
        <label htmlFor={`${id}-who`} className="ui-field__label">
          {t('assignee')}
        </label>
        <select
          id={`${id}-who`}
          name="assigneeId"
          defaultValue={props.currentAssigneeId ?? ''}
          className="ui-field__input"
        >
          <option value="">{t('noAssignee')}</option>
          {props.staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      {isNew && (
        <TextField
          label={t('titleLabel')}
          hint={t('titleHint')}
          name="title"
          maxLength={120}
          defaultValue={props.title ?? ''}
        />
      )}
      <TextField
        label={t('internalNote')}
        hint={t('internalNoteHint')}
        name="note"
        maxLength={2000}
      />
      <Button type="submit" size="large" block disabled={props.busy}>
        {props.busy ? t('saving') : isNew ? t('validateAndAssign') : t('assign')}
      </Button>
      {!isNew && (
        <Button variant="secondary" block onClick={props.onCancel}>
          {t('cancel')}
        </Button>
      )}
    </form>
  );
}

function MessageForm({
  kind,
  templates,
  busy,
  onCancel,
  onSubmit,
  onInvalid,
}: {
  kind: 'reject' | 'redirect' | 'resolve';
  templates: Props['templates'];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (v: { message: string; note: string; redirectTo: string }) => void;
  onInvalid: (e: ErrorKey) => void;
}) {
  const t = useTranslations('actions');
  const id = useId();
  const [message, setMessage] = useState('');
  const required = kind !== 'resolve';

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const redirectTo = String(f.get('redirectTo') ?? '').trim();
    if (kind === 'redirect' && redirectTo.length < 3) {
      onInvalid('redirectToRequired');
      return;
    }
    if (required && message.trim().length < 3) {
      onInvalid('reasonRequired');
      return;
    }
    onSubmit({ message: message.trim(), note: String(f.get('note') ?? '').trim(), redirectTo });
  }

  return (
    <form method="post" className="stack action-form" onSubmit={submit} noValidate>
      {kind === 'redirect' && (
        <TextField
          label={t('redirectTo')}
          hint={t('redirectToHint')}
          name="redirectTo"
          maxLength={200}
          aria-required
        />
      )}
      {templates.length > 0 && (
        <div className="ui-field">
          <label htmlFor={`${id}-tpl`} className="ui-field__label">
            {t('template')}
          </label>
          <select
            id={`${id}-tpl`}
            className="ui-field__input"
            defaultValue=""
            onChange={(e) => {
              const tpl = templates.find((x) => x.id === e.target.value);
              if (tpl) setMessage(tpl.body);
            }}
          >
            <option value="">{t('templatePlaceholder')}</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.title}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="ui-field">
        <label htmlFor={`${id}-msg`} className="ui-field__label">
          {required ? t('reason') : t('message')}
        </label>
        <span id={`${id}-msg-hint`} className="ui-field__hint">
          {t('messageRequiredHint')}
        </span>
        <textarea
          id={`${id}-msg`}
          name="message"
          className="ui-field__input action-form__textarea"
          rows={4}
          maxLength={2000}
          aria-required={required}
          aria-describedby={`${id}-msg-hint`}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>
      <TextField
        label={t('internalNote')}
        hint={t('internalNoteHint')}
        name="note"
        maxLength={2000}
      />
      <Button
        type="submit"
        variant={kind === 'reject' ? 'danger' : 'primary'}
        block
        disabled={busy}
      >
        {busy
          ? t('saving')
          : kind === 'reject'
            ? t('confirmReject')
            : kind === 'redirect'
              ? t('confirmRedirect')
              : t('confirmResolve')}
      </Button>
      <Button variant="secondary" block onClick={onCancel}>
        {t('cancel')}
      </Button>
    </form>
  );
}

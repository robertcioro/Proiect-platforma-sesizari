'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useAdminAction } from '../../../lib/admin-client';

/* ---------- Departamente ---------- */

interface Department {
  id: string;
  name: string;
  email: string | null;
  members: number;
}

export function DepartmentsAdmin({ departments }: { departments: Department[] }) {
  const t = useTranslations('departmentsAdmin');
  return (
    <div className="stack">
      <AddForm
        addLabel={t('add')}
        submitLabel={t('create')}
        path="/admin/departments"
        toBody={(f) => ({ name: f.get('name'), email: f.get('email') })}
      >
        <TextField label={t('name')} name="name" required minLength={2} maxLength={120} />
        <TextField label={t('email')} hint={t('emailHint')} name="email" type="email" />
      </AddForm>
      <ul className="admin-list">
        {departments.map((d) => (
          <EditableItem
            key={d.id}
            path={`/admin/departments/${d.id}`}
            toBody={(f) => ({ name: f.get('name'), email: f.get('email') })}
            summary={
              <>
                <strong>{d.name}</strong>
                <span className="row__meta">
                  {d.email ?? t('noEmail')} · {t('members', { count: d.members })}
                </span>
              </>
            }
          >
            <TextField label={t('name')} name="name" defaultValue={d.name} required minLength={2} />
            <TextField
              label={t('email')}
              hint={t('emailHint')}
              name="email"
              type="email"
              defaultValue={d.email ?? ''}
            />
          </EditableItem>
        ))}
      </ul>
    </div>
  );
}

/* ---------- Categorii ---------- */

interface Category {
  id: string;
  name: string;
  examples: string | null;
  slaHours: number;
  defaultDepartmentId: string | null;
  departmentName: string | null;
  isActive: boolean;
  reports: number;
}

export function CategoriesAdmin({
  categories,
  departments,
}: {
  categories: Category[];
  departments: Array<{ id: string; name: string }>;
}) {
  const t = useTranslations('categoriesAdmin');
  const ts = useTranslations('settings');
  const id = useId();
  const { run, error } = useAdminAction();

  const body = (f: FormData) => ({
    name: f.get('name'),
    examples: f.get('examples'),
    // Termenul se introduce în zile; serverul îl păstrează în ore.
    slaHours: Math.round(Number(f.get('days')) * 24),
    defaultDepartmentId: f.get('defaultDepartmentId') ?? '',
    isActive: f.get('isActive') === 'on',
  });

  const fields = (c?: Category) => (
    <>
      <TextField
        label={t('name')}
        name="name"
        defaultValue={c?.name}
        required
        minLength={2}
        maxLength={60}
      />
      <TextField
        label={t('examples')}
        name="examples"
        defaultValue={c?.examples ?? ''}
        maxLength={80}
      />
      <TextField
        label={t('days')}
        hint={t('daysHint')}
        name="days"
        type="number"
        min={1}
        max={30}
        step={1}
        required
        defaultValue={c ? String(Math.round(c.slaHours / 24) || 1) : '10'}
      />
      <div className="ui-field">
        <label htmlFor={`${id}-${c?.id ?? 'nou'}-dep`} className="ui-field__label">
          {t('department')}
        </label>
        <select
          id={`${id}-${c?.id ?? 'nou'}-dep`}
          name="defaultDepartmentId"
          defaultValue={c?.defaultDepartmentId ?? ''}
          className="ui-field__input"
        >
          <option value="">{t('noDepartment')}</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>
      <label className="admin-check">
        <input type="checkbox" name="isActive" defaultChecked={c?.isActive ?? true} />{' '}
        {t('isActive')}
      </label>
    </>
  );

  async function move(index: number, delta: number) {
    const ids = categories.map((c) => c.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    await run('/admin/categories/order', 'POST', { ids });
  }

  return (
    <div className="stack">
      <AddForm addLabel={t('add')} submitLabel={t('create')} path="/admin/categories" toBody={body}>
        {fields()}
      </AddForm>
      {error && <Alert tone="error">{error}</Alert>}
      <ul className="admin-list">
        {categories.map((c, i) => (
          <EditableItem
            key={c.id}
            path={`/admin/categories/${c.id}`}
            toBody={body}
            inactive={!c.isActive}
            summary={
              <>
                <strong>{c.name}</strong>{' '}
                {!c.isActive && <span className="muted">({ts('inactive')})</span>}
                <span className="row__meta">
                  {c.examples ?? '—'} · {t('daysValue', { days: Math.round(c.slaHours / 24) })} ·{' '}
                  {c.departmentName ?? t('noDepartment')} · {t('reports', { count: c.reports })}
                </span>
              </>
            }
            extraButtons={
              <>
                <Button
                  variant="secondary"
                  disabled={i === 0}
                  aria-label={ts('moveUp', { name: c.name })}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </Button>
                <Button
                  variant="secondary"
                  disabled={i === categories.length - 1}
                  aria-label={ts('moveDown', { name: c.name })}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </Button>
              </>
            }
          >
            {fields(c)}
          </EditableItem>
        ))}
      </ul>
    </div>
  );
}

/* ---------- Răspunsuri-șablon ---------- */

interface Template {
  id: string;
  title: string;
  body: string;
  isActive: boolean;
}

export function TemplatesAdmin({ templates }: { templates: Template[] }) {
  const t = useTranslations('templatesAdmin');
  const ts = useTranslations('settings');
  const id = useId();
  const { run, error } = useAdminAction();

  const body = (f: FormData) => ({
    title: f.get('title'),
    body: f.get('body'),
    isActive: f.get('isActive') === 'on',
  });
  const fields = (tpl?: Template) => (
    <>
      <TextField
        label={t('title')}
        name="title"
        defaultValue={tpl?.title}
        required
        minLength={2}
        maxLength={80}
      />
      <div className="ui-field">
        <label htmlFor={`${id}-${tpl?.id ?? 'nou'}-body`} className="ui-field__label">
          {t('body')}
        </label>
        <textarea
          id={`${id}-${tpl?.id ?? 'nou'}-body`}
          name="body"
          defaultValue={tpl?.body}
          rows={4}
          required
          minLength={3}
          maxLength={2000}
          className="ui-field__input action-form__textarea"
        />
      </div>
      <label className="admin-check">
        <input type="checkbox" name="isActive" defaultChecked={tpl?.isActive ?? true} />{' '}
        {t('isActive')}
      </label>
    </>
  );

  async function move(index: number, delta: number) {
    const ids = templates.map((x) => x.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    await run('/admin/templates/order', 'POST', { ids });
  }

  return (
    <div className="stack">
      <AddForm addLabel={t('add')} submitLabel={t('create')} path="/admin/templates" toBody={body}>
        {fields()}
      </AddForm>
      {error && <Alert tone="error">{error}</Alert>}
      <ul className="admin-list">
        {templates.map((tpl, i) => (
          <EditableItem
            key={tpl.id}
            path={`/admin/templates/${tpl.id}`}
            toBody={body}
            inactive={!tpl.isActive}
            summary={
              <>
                <strong>{tpl.title}</strong>{' '}
                {!tpl.isActive && <span className="muted">({ts('inactive')})</span>}
                <span className="row__meta admin-quote">{tpl.body}</span>
              </>
            }
            extraButtons={
              <>
                <Button
                  variant="secondary"
                  disabled={i === 0}
                  aria-label={ts('moveUp', { name: tpl.title })}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </Button>
                <Button
                  variant="secondary"
                  disabled={i === templates.length - 1}
                  aria-label={ts('moveDown', { name: tpl.title })}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </Button>
              </>
            }
          >
            {fields(tpl)}
          </EditableItem>
        ))}
      </ul>
    </div>
  );
}

/* ---------- piese comune ---------- */

function AddForm({
  addLabel,
  submitLabel,
  path,
  toBody,
  children,
}: {
  addLabel: string;
  submitLabel: string;
  path: string;
  toBody: (f: FormData) => unknown;
  children: ReactNode;
}) {
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [open, setOpen] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    if (await run(path, 'POST', toBody(new FormData(formEl)))) {
      formEl.reset();
      setOpen(false);
    }
  }

  if (!open) return <Button onClick={() => setOpen(true)}>{addLabel}</Button>;
  return (
    <Card className="stack">
      <h2 className="admin-form__title">{addLabel}</h2>
      {error && <Alert tone="error">{error}</Alert>}
      <form method="post" className="admin-form" onSubmit={submit}>
        {children}
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : submitLabel}
          </Button>
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {ts('cancel')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function EditableItem({
  path,
  toBody,
  summary,
  children,
  extraButtons,
  inactive,
}: {
  path: string;
  toBody: (f: FormData) => unknown;
  summary: ReactNode;
  children: ReactNode;
  extraButtons?: ReactNode;
  inactive?: boolean;
}) {
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [editing, setEditing] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (await run(path, 'PATCH', toBody(new FormData(e.currentTarget)))) setEditing(false);
  }

  return (
    <li className={inactive ? 'admin-item admin-item--inactive' : 'admin-item'}>
      {editing ? (
        <form method="post" className="admin-form" onSubmit={submit}>
          {error && <Alert tone="error">{error}</Alert>}
          {children}
          <div className="admin-form__actions">
            <Button type="submit" disabled={busy}>
              {busy ? ts('saving') : ts('save')}
            </Button>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              {ts('cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <div className="admin-item__row">
          <div className="admin-item__summary">{summary}</div>
          <div className="admin-actions__buttons">
            {extraButtons}
            <Button variant="secondary" onClick={() => setEditing(true)}>
              {ts('edit')}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

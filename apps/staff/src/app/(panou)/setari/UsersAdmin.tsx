'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { useAdminAction } from '../../../lib/admin-client';
import { ConfirmButton } from './ConfirmButton';

type Role = 'operator' | 'field_worker' | 'admin';

interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  departmentId: string | null;
  departmentName: string | null;
  isActive: boolean;
  has2fa: boolean;
  isLocked: boolean;
  invitationPending: boolean;
  isMe: boolean;
  isSupport: boolean;
}

interface Department {
  id: string;
  name: string;
}

const ROLES: Role[] = ['operator', 'field_worker', 'admin'];

export function UsersAdmin({
  users,
  departments,
  fieldTeam,
}: {
  users: User[];
  departments: Department[];
  /** Echipa din teren oprită de platformă: rolul „executant” nu se mai poate alege. */
  fieldTeam: boolean;
}) {
  const roles = ROLES.filter((r) => fieldTeam || r !== 'field_worker');
  const t = useTranslations('users');
  const tr = useTranslations('roles');
  return (
    <div className="stack">
      <AddUser departments={departments} roles={roles} />
      <Card className="table-card">
        <div className="table-scroll">
          <table className="reports-table admin-table">
            <caption className="ui-visually-hidden">{t('tableCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('colName')}</th>
                <th scope="col">{t('colRole')}</th>
                <th scope="col">{t('colTeam')}</th>
                <th scope="col">{t('colStatus')}</th>
                <th scope="col">{t('colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <UserRow
                  key={u.id}
                  user={u}
                  departments={departments}
                  roleLabel={tr(u.role)}
                  roles={roles}
                />
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function AddUser({ departments, roles }: { departments: Department[]; roles: Role[] }) {
  const t = useTranslations('users');
  const ts = useTranslations('settings');
  const tr = useTranslations('roles');
  const id = useId();
  const { run, busy, error } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role>('operator');
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const f = new FormData(formEl);
    const ok = await run('/admin/users', 'POST', {
      name: f.get('name'),
      email: f.get('email'),
      role: f.get('role'),
      departmentId: f.get('departmentId') ?? '',
    });
    if (ok) {
      formEl.reset();
      setRole('operator');
      setDone(true);
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <div className="stack">
        {done && <Alert>{t('created')}</Alert>}
        <Button
          onClick={() => {
            setOpen(true);
            setDone(false);
          }}
        >
          {t('add')}
        </Button>
      </div>
    );
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('addTitle')}</h2>
      <p className="muted">{t('addHint')}</p>
      {error && <Alert tone="error">{error}</Alert>}
      <form method="post" className="admin-form" onSubmit={submit}>
        <TextField
          label={t('name')}
          name="name"
          required
          minLength={2}
          maxLength={120}
          autoComplete="off"
        />
        <TextField label={t('email')} name="email" type="email" required autoComplete="off" />
        <div className="ui-field">
          <label htmlFor={`${id}-role`} className="ui-field__label">
            {t('role')}
          </label>
          <select
            id={`${id}-role`}
            name="role"
            className="ui-field__input"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {tr(r)}
              </option>
            ))}
          </select>
        </div>
        {role === 'field_worker' && (
          <div className="ui-field">
            <label htmlFor={`${id}-dep`} className="ui-field__label">
              {t('team')}
            </label>
            <select
              id={`${id}-dep`}
              name="departmentId"
              className="ui-field__input"
              defaultValue=""
            >
              <option value="">{t('noTeam')}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : t('create')}
          </Button>
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {ts('cancel')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function UserRow({
  user: u,
  departments,
  roleLabel,
  roles,
}: {
  user: User;
  departments: Department[];
  roleLabel: string;
  roles: Role[];
}) {
  const t = useTranslations('users');
  const ts = useTranslations('settings');
  const tr = useTranslations('roles');
  const id = useId();
  const { run, busy, error } = useAdminAction();
  const [editing, setEditing] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

  // Contul de suport al platformei: doar informativ, fără acțiuni.
  if (u.isSupport) {
    return (
      <tr className="row--inactive">
        <td>
          <strong>{u.name}</strong>
          <span className="row__meta">{t('supportAccountHint')}</span>
        </td>
        <td>{roleLabel}</td>
        <td>
          <span className="muted">—</span>
        </td>
        <td>{t('supportAccount')}</td>
        <td className="admin-actions">
          <span className="muted">{t('supportAccountNoActions')}</span>
        </td>
      </tr>
    );
  }

  const status = !u.isActive
    ? t('statusInactive')
    : u.isLocked
      ? t('statusLocked')
      : u.invitationPending
        ? t('statusInvited')
        : t('statusActive');

  async function saveEdit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const role = f.get('role') as Role;
    // Invitație neacceptată: emailul greșit se corectează, iar invitația pleacă din nou.
    const email = String(f.get('email') ?? '').trim();
    if (u.invitationPending && email && email.toLowerCase() !== u.email.toLowerCase()) {
      if (!(await run(`/admin/users/${u.id}/email`, 'POST', { email }))) return;
      setInfo(t('emailCorrected'));
    }
    if (
      await run(`/admin/users/${u.id}`, 'PATCH', {
        name: f.get('name'),
        role,
        departmentId: role === 'field_worker' ? (f.get('departmentId') ?? '') : null,
      })
    )
      setEditing(false);
  }

  async function act(
    path: string,
    message: string,
    body?: unknown,
    method: 'POST' | 'PATCH' = 'POST',
  ) {
    setInfo(null);
    if (await run(path, method, body)) setInfo(message);
  }

  return (
    <tr className={u.isActive ? undefined : 'row--inactive'}>
      <td>
        <strong>{u.name}</strong> {u.isMe && <span className="muted">{t('you')}</span>}
        <span className="row__meta">{u.email}</span>
      </td>
      <td>{roleLabel}</td>
      <td>{u.departmentName ?? <span className="muted">—</span>}</td>
      <td>
        <span className={!u.isActive || u.isLocked ? 'due--overdue' : undefined}>{status}</span>
        <span className="row__meta">{u.has2fa ? t('twoFa') : t('noTwoFa')}</span>
      </td>
      <td className="admin-actions">
        {error && <Alert tone="error">{error}</Alert>}
        {info && <Alert>{info}</Alert>}
        {editing ? (
          <form method="post" className="admin-form admin-form--inline" onSubmit={saveEdit}>
            <TextField label={t('name')} name="name" defaultValue={u.name} required minLength={2} />
            {u.invitationPending && (
              <TextField
                label={t('email')}
                hint={t('emailCorrectHint')}
                name="email"
                type="email"
                defaultValue={u.email}
                required
                autoComplete="off"
              />
            )}
            <div className="ui-field">
              <label htmlFor={`${id}-role`} className="ui-field__label">
                {t('role')}
              </label>
              <select
                id={`${id}-role`}
                name="role"
                defaultValue={u.role}
                className="ui-field__input"
                disabled={u.isMe}
              >
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {tr(r)}
                  </option>
                ))}
              </select>
              {u.isMe && <input type="hidden" name="role" value={u.role} />}
            </div>
            <div className="ui-field">
              <label htmlFor={`${id}-dep`} className="ui-field__label">
                {t('team')}
              </label>
              <select
                id={`${id}-dep`}
                name="departmentId"
                defaultValue={u.departmentId ?? ''}
                className="ui-field__input"
              >
                <option value="">{t('noTeam')}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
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
          <div className="admin-actions__buttons">
            <Button variant="secondary" disabled={busy} onClick={() => setEditing(true)}>
              {ts('edit')}
            </Button>
            {u.invitationPending && u.isActive && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => act(`/admin/users/${u.id}/resend-invitation`, t('resendDone'))}
              >
                {t('resend')}
              </Button>
            )}
            {u.isLocked && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => act(`/admin/users/${u.id}/unlock`, t('done'))}
              >
                {t('unlock')}
              </Button>
            )}
            {u.has2fa && !u.isMe && (
              <ConfirmButton
                variant="secondary"
                disabled={busy}
                onConfirm={() => act(`/admin/users/${u.id}/reset-2fa`, t('reset2faDone'))}
              >
                {t('reset2fa')}
              </ConfirmButton>
            )}
            {!u.isMe &&
              (u.isActive ? (
                <ConfirmButton
                  variant="secondary"
                  armedVariant="danger"
                  disabled={busy}
                  onConfirm={() =>
                    act(`/admin/users/${u.id}`, t('done'), { isActive: false }, 'PATCH')
                  }
                >
                  {t('deactivate')}
                </ConfirmButton>
              ) : (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    act(`/admin/users/${u.id}`, t('done'), { isActive: true }, 'PATCH')
                  }
                >
                  {t('activate')}
                </Button>
              ))}
          </div>
        )}
      </td>
    </tr>
  );
}

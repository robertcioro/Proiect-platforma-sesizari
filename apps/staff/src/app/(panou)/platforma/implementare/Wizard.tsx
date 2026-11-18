'use client';

import { FEATURES, type FeatureKey } from '@sesizo/shared';
import { Alert, Button, Card, TextField } from '@sesizo/ui';
import type { LatLng } from '@sesizo/ui/map';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import type { InstitutionType, OnboardingState, StructureItem } from '../../../../lib/api.server';
import { useAdminAction } from '../../../../lib/admin-client';
import { slugify } from '../PlatformAdmin';
import { apiFetch } from '../../../../lib/reauth';

// Harta (Leaflet) se încarcă doar în browser.
const MapView = dynamic(() => import('@sesizo/ui/map'), {
  ssr: false,
  loading: () => <div className="ui-map platform-map" aria-hidden="true" />,
});

const ROMANIA = { lat: 45.9432, lng: 24.9668 };
const CITY_ZOOM = 13;
const STEPS = ['basics', 'structure', 'features', 'registry', 'privacy', 'team', 'launch'] as const;
const TYPES: InstitutionType[] = ['municipiu', 'oras', 'comuna', 'cj', 'utilitati'];
const TEAM_ROLES = ['admin', 'operator', 'field_worker'] as const;
const MONTHS = [6, 12, 24, 36, 48, 60];

/** Pasul 1 pentru o instituție nouă: nume, adresă, centrul hărții. Apoi asistentul complet. */
export function NewDraft({ publicUrl }: { publicUrl: string | null }) {
  const t = useTranslations('onboarding');
  const router = useRouter();
  const { busy, error, setError } = useAdminAction();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [center, setCenter] = useState<LatLng>(ROMANIA);
  const [moved, setMoved] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [sending, setSending] = useState(false);
  const ts = useTranslations('settings');

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!moved) {
      setMapError(true);
      return;
    }
    setSending(true);
    setError(null);
    const res = await apiFetch('/api/platform/onboarding', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        slug,
        map: { lat: center.lat, lng: center.lng, zoom: CITY_ZOOM },
      }),
    }).catch(() => null);
    if (res?.status === 201) {
      const { id } = (await res.json()) as { id: string };
      router.push(`/platforma/implementare/${id}`);
      return;
    }
    const body = (await res?.json().catch(() => ({}))) as { code?: string } | undefined;
    setError(
      body?.code === 'slug_taken'
        ? ts('errors.slug_taken')
        : res?.status === 400
          ? ts('errors.validation')
          : ts('errors.unknown'),
    );
    setSending(false);
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('basicsTitle')}</h2>
      <p className="muted">{t('newIntro')}</p>
      {error && <Alert tone="error">{error}</Alert>}
      <form method="post" className="admin-form" onSubmit={submit} noValidate>
        <TextField
          label={t('name')}
          hint={t('nameHint')}
          name="name"
          required
          minLength={3}
          maxLength={120}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!slugEdited) setSlug(slugify(e.target.value));
          }}
        />
        <TextField
          label={t('slug')}
          hint={t('slugHint', { url: `${publicUrl ?? ''}/${slug || 'primaria-exemplu'}` })}
          name="slug"
          required
          maxLength={60}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          value={slug}
          onChange={(e) => {
            setSlug(e.target.value.toLowerCase());
            setSlugEdited(true);
          }}
        />
        <MapField
          center={center}
          zoom={moved ? CITY_ZOOM : 7}
          error={mapError}
          onChange={(c) => {
            setCenter(c);
            setMoved(true);
            setMapError(false);
          }}
        />
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy || sending}>
            {sending ? ts('saving') : t('createAndContinue')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function MapField({
  center,
  zoom,
  error,
  onChange,
}: {
  center: LatLng;
  zoom: number;
  error: boolean;
  onChange: (c: LatLng) => void;
}) {
  const t = useTranslations('onboarding');
  const id = useId();
  return (
    <div className="ui-field">
      <p id={`${id}-map`} className="ui-field__label">
        {t('mapCenter')}
      </p>
      <p className="ui-field__hint">{t('mapHint')}</p>
      <div className={error ? 'map-wrap map-wrap--error' : 'map-wrap'}>
        <MapView
          className="platform-map"
          center={center}
          zoom={zoom}
          label={t('mapLabel')}
          onCenterChange={onChange}
        />
      </div>
      {error && (
        <p className="ui-field__error" role="alert">
          {t('mapRequired')}
        </p>
      )}
    </div>
  );
}

/** Asistentul complet (pașii 1–7) pentru o instituție „în pregătire”. */
export function OnboardingWizard({
  state,
  templates,
  publicUrl,
}: {
  state: OnboardingState;
  templates: Record<InstitutionType, StructureItem[]>;
  publicUrl: string | null;
}) {
  const t = useTranslations('onboarding');
  const [step, setStep] = useState(Math.min(Math.max(state.step, 1), STEPS.length));
  const headingRef = useRef<HTMLHeadingElement>(null);
  const done = completion(state);

  function go(n: number) {
    setStep(n);
    // Progresul se păstrează (reluare mai târziu); o eroare aici nu oprește asistentul.
    void apiFetch(`/api/platform/onboarding/${state.id}/step`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step: n }),
    }).catch(() => undefined);
    requestAnimationFrame(() => headingRef.current?.focus());
  }
  const next = () => go(Math.min(step + 1, STEPS.length));
  const key = STEPS[step - 1]!;

  return (
    <div className="wizard">
      <nav aria-label={t('stepsLabel')} className="wizard__steps">
        <div className="wizard__progress" aria-hidden="true">
          <div style={{ width: `${(step / STEPS.length) * 100}%` }} />
        </div>
        <p className="muted small">{t('stepOf', { step, total: STEPS.length })}</p>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s}>
              <button
                type="button"
                className="wizard__step"
                aria-current={i + 1 === step ? 'step' : undefined}
                onClick={() => go(i + 1)}
              >
                <span
                  className={
                    done[s]
                      ? 'wizard__badge wizard__badge--done'
                      : i + 1 === step
                        ? 'wizard__badge wizard__badge--current'
                        : 'wizard__badge'
                  }
                  aria-hidden="true"
                >
                  {done[s] ? '✓' : i + 1}
                </span>
                {t(`step.${s}`)}
                {done[s] && <span className="ui-visually-hidden"> ({t('stepDone')})</span>}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <Card className="wizard__body stack">
        <h2 ref={headingRef} tabIndex={-1} className="wizard__title">
          {t(`step.${key}`)}
        </h2>
        <p className="muted">{t(`intro.${key}`)}</p>
        {key === 'basics' && <StepBasics state={state} publicUrl={publicUrl} onDone={next} />}
        {key === 'structure' && <StepStructure state={state} templates={templates} onDone={next} />}
        {key === 'features' && <StepFeatures state={state} onDone={next} />}
        {key === 'registry' && <StepRegistry state={state} onDone={next} />}
        {key === 'privacy' && <StepPrivacy state={state} onDone={next} />}
        {key === 'team' && <StepTeam state={state} onDone={next} />}
        {key === 'launch' && <StepLaunch state={state} done={done} onGo={go} />}
        {step > 1 && (
          <div>
            <button type="button" className="link-button" onClick={() => go(step - 1)}>
              ← {t('back')}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}

/** Ce e gata, pentru bife și pentru verificarea de la final. */
function completion(s: OnboardingState): Record<(typeof STEPS)[number], boolean> {
  return {
    basics: Boolean(s.name && s.map),
    structure: s.categories.length > 0,
    features: true,
    registry: true,
    privacy: Boolean(s.privacy.dpoName || s.privacy.dpoEmail),
    team: s.people.some((p) => p.role === 'admin'),
    launch: Boolean(s.launchedAt),
  };
}

function SaveRow({ busy, label }: { busy: boolean; label?: string }) {
  const t = useTranslations('onboarding');
  const ts = useTranslations('settings');
  return (
    <div className="admin-form__actions">
      <Button type="submit" disabled={busy}>
        {busy ? ts('saving') : (label ?? t('saveAndContinue'))}
      </Button>
    </div>
  );
}

function StepBasics({
  state,
  publicUrl,
  onDone,
}: {
  state: OnboardingState;
  publicUrl: string | null;
  onDone: () => void;
}) {
  const t = useTranslations('onboarding');
  const { run, busy, error } = useAdminAction();
  const [center, setCenter] = useState<LatLng>(state.map ?? ROMANIA);
  const [color, setColor] = useState(state.actionColor ?? '#1f4fd8');
  const [customColor, setCustomColor] = useState(Boolean(state.actionColor));
  const [logoError, setLogoError] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const router = useRouter();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await run(`/platform/onboarding/${state.id}/basics`, 'PUT', {
      name: String(f.get('name') ?? '').trim(),
      map: { lat: center.lat, lng: center.lng, zoom: state.map?.zoom ?? CITY_ZOOM },
      actionColor: customColor ? color : null,
    });
    if (ok) onDone();
  }

  async function uploadLogo(file: File | undefined) {
    if (!file) return;
    setLogoBusy(true);
    setLogoError(null);
    const body = new FormData();
    body.set('logo', file);
    const res = await apiFetch(`/api/platform/onboarding/${state.id}/logo`, {
      method: 'PUT',
      credentials: 'same-origin',
      body,
    }).catch(() => null);
    setLogoBusy(false);
    if (res?.ok) router.refresh();
    else setLogoError(t('logoInvalid'));
  }

  return (
    <form method="post" className="admin-form" onSubmit={submit} noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      <TextField label={t('name')} name="name" required minLength={3} defaultValue={state.name} />
      <p className="muted small">{t('slugFixed', { url: `${publicUrl ?? ''}/${state.slug}` })}</p>
      <MapField
        center={center}
        zoom={state.map?.zoom ?? CITY_ZOOM}
        error={false}
        onChange={setCenter}
      />
      <fieldset className="wizard__fieldset">
        <legend className="ui-field__label">{t('color')}</legend>
        <label className="wizard__check">
          <input
            type="checkbox"
            checked={customColor}
            onChange={(e) => setCustomColor(e.target.checked)}
          />
          {t('colorCustom')}
        </label>
        {customColor && (
          <label className="wizard__color">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            <span className="mono">{color}</span>
          </label>
        )}
        <p className="ui-field__hint">{t('colorHint')}</p>
      </fieldset>
      <fieldset className="wizard__fieldset">
        <legend className="ui-field__label">{t('logo')}</legend>
        {state.logoVersion && (
          <img
            src={`/api/platform/onboarding/${state.id}/logo?v=${state.logoVersion}`}
            alt={t('logoAlt', { name: state.name })}
            className="wizard__logo"
          />
        )}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-describedby="logo-hint"
          disabled={logoBusy}
          onChange={(e) => void uploadLogo(e.target.files?.[0])}
        />
        <p id="logo-hint" className="ui-field__hint">
          {logoBusy ? t('logoUploading') : t('logoHint')}
        </p>
        {logoError && <Alert tone="error">{logoError}</Alert>}
      </fieldset>
      <SaveRow busy={busy} />
    </form>
  );
}

function StepStructure({
  state,
  templates,
  onDone,
}: {
  state: OnboardingState;
  templates: Record<InstitutionType, StructureItem[]>;
  onDone: () => void;
}) {
  const t = useTranslations('onboarding');
  const { run, busy, error } = useAdminAction();
  const [type, setType] = useState<InstitutionType>(state.type ?? 'municipiu');
  const [rows, setRows] = useState<StructureItem[]>(
    state.categories.length ? state.categories : templates[state.type ?? 'municipiu'],
  );

  function pick(tp: InstitutionType) {
    setType(tp);
    setRows(templates[tp]);
  }
  function edit(i: number, patch: Partial<StructureItem>) {
    setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const items = rows.filter((r) => r.category.trim() && r.department.trim());
    if (await run(`/platform/onboarding/${state.id}/structure`, 'PUT', { type, items })) onDone();
  }

  if (state.launchedAt) return <Alert>{t('launchedLocked')}</Alert>;
  return (
    <form method="post" className="admin-form" onSubmit={submit} noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      <fieldset className="wizard__fieldset">
        <legend className="ui-field__label">{t('typeLegend')}</legend>
        <div className="wizard__types">
          {TYPES.map((tp) => (
            <button
              key={tp}
              type="button"
              className="wizard__type"
              aria-pressed={type === tp}
              onClick={() => pick(tp)}
            >
              <strong>{t(`type.${tp}`)}</strong>
              <span className="muted small">{t(`typeHint.${tp}`)}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <div className="table-scroll">
        <table className="reports-table admin-table">
          <caption className="ui-visually-hidden">{t('structureCaption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('colCategory')}</th>
              <th scope="col">{t('colDepartment')}</th>
              <th scope="col">{t('colDays')}</th>
              <th scope="col">
                <span className="ui-visually-hidden">{t('colActions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <input
                    className="ui-field__input"
                    aria-label={t('colCategory')}
                    value={r.category}
                    maxLength={80}
                    onChange={(e) => edit(i, { category: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    className="ui-field__input"
                    aria-label={t('colDepartment')}
                    value={r.department}
                    maxLength={120}
                    onChange={(e) => edit(i, { department: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    className="ui-field__input wizard__days"
                    aria-label={t('colDays')}
                    type="number"
                    min={1}
                    max={30}
                    value={Math.max(1, Math.round(r.slaHours / 24))}
                    onChange={(e) =>
                      edit(i, { slaHours: Math.min(30, Math.max(1, Number(e.target.value))) * 24 })
                    }
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setRows((x) => x.filter((_, j) => j !== i))}
                    aria-label={t('removeRow', { name: r.category || '—' })}
                  >
                    {t('remove')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <button
          type="button"
          className="link-button"
          onClick={() =>
            setRows((x) => [...x, { category: '', examples: '', slaHours: 240, department: '' }])
          }
        >
          + {t('addRow')}
        </button>
      </div>
      <p className="ui-field__hint">{t('structureHint')}</p>
      <SaveRow busy={busy} />
    </form>
  );
}

function StepFeatures({ state, onDone }: { state: OnboardingState; onDone: () => void }) {
  const t = useTranslations('onboarding');
  const tp = useTranslations('platform');
  const { run, busy, error } = useAdminAction();
  const id = useId();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const features = Object.fromEntries(FEATURES.map((k) => [k, f.get(k) === 'on']));
    if (await run(`/platform/institutions/${state.id}/features`, 'PUT', { features })) onDone();
  }
  return (
    <form method="post" className="admin-form" onSubmit={submit}>
      {error && <Alert tone="error">{error}</Alert>}
      <fieldset className="features-list">
        <legend className="ui-visually-hidden">{t('step.features')}</legend>
        {FEATURES.map((k: FeatureKey) => (
          <div key={k} className="features-list__item">
            <input
              type="checkbox"
              id={`${id}-${k}`}
              name={k}
              defaultChecked={state.features[k]}
              aria-describedby={`${id}-${k}-hint`}
            />
            <label htmlFor={`${id}-${k}`}>
              <strong>{tp(`feature.${k}`)}</strong>
              <span id={`${id}-${k}-hint`} className="muted features-list__hint">
                {tp(`featureHint.${k}`)}
              </span>
            </label>
          </div>
        ))}
      </fieldset>
      <SaveRow busy={busy} />
    </form>
  );
}

function StepRegistry({ state, onDone }: { state: OnboardingState; onDone: () => void }) {
  const t = useTranslations('onboarding');
  const { run, busy, error } = useAdminAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const nextNumber = Number(new FormData(e.currentTarget).get('nextNumber'));
    if (await run(`/platform/onboarding/${state.id}/registry`, 'PUT', { nextNumber })) onDone();
  }
  if (!state.features.registry) {
    return (
      <div className="stack">
        <Alert>{t('registryOff')}</Alert>
        <div className="admin-form__actions">
          <Button onClick={onDone}>{t('continue')}</Button>
        </div>
      </div>
    );
  }
  return (
    <form method="post" className="admin-form" onSubmit={submit}>
      {error && <Alert tone="error">{error}</Alert>}
      <TextField
        label={t('nextNumber')}
        hint={t('nextNumberHint')}
        name="nextNumber"
        type="number"
        min={1}
        required
        defaultValue={state.nextRegistrationNumber}
      />
      <SaveRow busy={busy} />
    </form>
  );
}

function StepPrivacy({ state, onDone }: { state: OnboardingState; onDone: () => void }) {
  const t = useTranslations('onboarding');
  const tpa = useTranslations('privacyAdmin');
  const { run, busy, error } = useAdminAction();
  const id = useId();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await run(`/platform/onboarding/${state.id}/privacy`, 'PUT', {
      dpoName: f.get('dpoName'),
      dpoEmail: f.get('dpoEmail'),
      retentionMonths: Number(f.get('retentionMonths')),
    });
    if (ok) onDone();
  }
  return (
    <form method="post" className="admin-form" onSubmit={submit} noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      <TextField
        label={tpa('dpoName')}
        hint={tpa('dpoNameHint')}
        name="dpoName"
        maxLength={120}
        defaultValue={state.privacy.dpoName ?? ''}
      />
      <TextField
        label={tpa('dpoEmail')}
        name="dpoEmail"
        type="email"
        defaultValue={state.privacy.dpoEmail ?? ''}
      />
      <div className="ui-field">
        <label htmlFor={`${id}-months`} className="ui-field__label">
          {tpa('retention')}
        </label>
        <select
          id={`${id}-months`}
          name="retentionMonths"
          defaultValue={String(state.privacy.retentionMonths)}
          className="ui-field__input"
        >
          {MONTHS.map((m) => (
            <option key={m} value={m}>
              {tpa('months', { count: m })}
            </option>
          ))}
        </select>
      </div>
      <p className="ui-field__hint">{t('privacyHint')}</p>
      <SaveRow busy={busy} />
    </form>
  );
}

/** Rând din Excel: „Nume, Email, Rol, Departament” (tab, punct și virgulă sau virgulă). */
export function parsePeople(text: string) {
  const roleOf = (r: string): (typeof TEAM_ROLES)[number] | null => {
    const n = r.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    if (n.startsWith('admin')) return 'admin';
    if (n.startsWith('oper')) return 'operator';
    if (n.startsWith('exec') || n.startsWith('teren') || n === 'field_worker')
      return 'field_worker';
    return null;
  };
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(line.includes('\t') ? '\t' : line.includes(';') ? ';' : ','))
    .map((cells) => cells.map((c) => c.trim()))
    .filter((cells) => cells[1]?.includes('@'))
    .map(([name = '', email = '', role = '', department = '']) => ({
      name,
      email,
      role: roleOf(role),
      department,
    }));
}

function StepTeam({ state, onDone }: { state: OnboardingState; onDone: () => void }) {
  const t = useTranslations('onboarding');
  const tr = useTranslations('roles');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const id = useId();
  const [pasteResult, setPasteResult] = useState<string | null>(null);
  const roles = TEAM_ROLES.filter((r) => r !== 'field_worker' || state.features.fieldTeam);

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const ok = await run(`/platform/onboarding/${state.id}/people`, 'POST', {
      name: f.get('name'),
      email: f.get('email'),
      role: f.get('role'),
      department: f.get('department') ?? '',
    });
    if (ok) form.reset();
  }

  async function importPasted(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const people = parsePeople(String(new FormData(form).get('paste') ?? ''));
    let added = 0;
    let failed = 0;
    for (const p of people) {
      const res = await apiFetch(`/api/platform/onboarding/${state.id}/people`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...p, role: p.role ?? 'operator' }),
      }).catch(() => null);
      if (res?.ok) added += 1;
      else failed += 1;
    }
    setPasteResult(t('pasteResult', { added, failed }));
    if (added) form.reset();
    // Lista se reîncarcă prin acțiunea următoare; aici, direct.
    await run(`/platform/onboarding/${state.id}/step`, 'PUT', { step: 6 });
  }

  if (state.launchedAt) return <Alert>{t('launchedLocked')}</Alert>;
  return (
    <div className="stack">
      {error && <Alert tone="error">{error}</Alert>}
      {state.people.length === 0 ? (
        <p className="muted">{t('teamEmpty')}</p>
      ) : (
        <div className="table-scroll">
          <table className="reports-table admin-table">
            <caption className="ui-visually-hidden">{t('teamCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('personName')}</th>
                <th scope="col">{t('personEmail')}</th>
                <th scope="col">{t('personRole')}</th>
                <th scope="col">{t('personDepartment')}</th>
                <th scope="col">
                  <span className="ui-visually-hidden">{t('colActions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {state.people.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.email}</td>
                  <td>{tr(p.role)}</td>
                  <td>{p.department ?? '—'}</td>
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      disabled={busy}
                      onClick={() =>
                        void run(`/platform/onboarding/${state.id}/people/${p.id}`, 'DELETE')
                      }
                      aria-label={t('removePerson', { name: p.name })}
                    >
                      {t('remove')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form method="post" className="admin-form wizard__person" onSubmit={add}>
        <h3 className="admin-form__title">{t('addPerson')}</h3>
        <TextField label={t('personName')} name="name" required minLength={2} maxLength={120} />
        <TextField label={t('personEmail')} name="email" type="email" required />
        <div className="ui-field">
          <label htmlFor={`${id}-role`} className="ui-field__label">
            {t('personRole')}
          </label>
          <select id={`${id}-role`} name="role" className="ui-field__input" defaultValue="admin">
            {roles.map((r) => (
              <option key={r} value={r}>
                {tr(r)}
              </option>
            ))}
          </select>
        </div>
        <div className="ui-field">
          <label htmlFor={`${id}-dep`} className="ui-field__label">
            {t('personDepartment')}
          </label>
          <select id={`${id}-dep`} name="department" className="ui-field__input" defaultValue="">
            <option value="">—</option>
            {state.departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
        <div className="admin-form__actions">
          <Button type="submit" variant="secondary" disabled={busy}>
            {busy ? ts('saving') : t('addPersonButton')}
          </Button>
        </div>
      </form>

      <form method="post" className="admin-form" onSubmit={importPasted}>
        <div className="ui-field">
          <label htmlFor={`${id}-paste`} className="ui-field__label">
            {t('paste')}
          </label>
          <p id={`${id}-paste-hint`} className="ui-field__hint">
            {t('pasteHint')}
          </p>
          <textarea
            id={`${id}-paste`}
            name="paste"
            rows={4}
            aria-describedby={`${id}-paste-hint`}
            className="ui-field__input action-form__textarea"
            placeholder={
              'Ana Popescu\tana@primaria.ro\tAdministrator\nIon Ionescu\tion@primaria.ro\tExecutant\tDirecția Drumuri'
            }
          />
        </div>
        {pasteResult && <Alert>{pasteResult}</Alert>}
        <div className="admin-form__actions">
          <Button type="submit" variant="secondary" disabled={busy}>
            {t('pasteButton')}
          </Button>
        </div>
      </form>

      <div className="admin-form__actions">
        <Button onClick={onDone}>{t('continue')}</Button>
      </div>
    </div>
  );
}

function StepLaunch({
  state,
  done,
  onGo,
}: {
  state: OnboardingState;
  done: Record<(typeof STEPS)[number], boolean>;
  onGo: (n: number) => void;
}) {
  const t = useTranslations('onboarding');
  const router = useRouter();
  const { run, busy, error } = useAdminAction();
  const off = FEATURES.filter((k) => !state.features[k]).length;
  const checks = [
    { ok: done.basics, step: 1, text: t('checkBasics', { name: state.name }), required: true },
    {
      ok: done.structure,
      step: 2,
      text: t('checkStructure', {
        categories: state.categories.length,
        departments: state.departments.length,
      }),
      required: true,
    },
    { ok: true, step: 3, text: t('checkFeatures', { off }), required: false },
    // Programările (pornite aici) se configurează apoi de adminul primăriei.
    ...(state.features.appointments
      ? [{ ok: true, step: 3, text: t('checkAppointments'), required: false }]
      : []),
    // Harta orașului: după lansare, primăria pune pe hartă avariile, lucrările, anunțurile.
    ...(state.features.cityMap
      ? [{ ok: true, step: 3, text: t('checkCityMap'), required: false }]
      : []),
    {
      ok: true,
      step: 4,
      text: state.features.registry
        ? t('checkRegistry', { n: state.nextRegistrationNumber })
        : t('checkRegistryOff'),
      required: false,
    },
    {
      ok: done.privacy,
      step: 5,
      text: done.privacy ? t('checkPrivacy') : t('checkPrivacyMissing'),
      required: false,
    },
    {
      ok: done.team,
      step: 6,
      text: t('checkTeam', {
        people: state.people.length,
        admins: state.people.filter((p) => p.role === 'admin').length,
      }),
      required: true,
    },
  ];
  const ready = checks.every((c) => c.ok || !c.required);

  if (state.launchedAt) {
    return (
      <div className="stack">
        <Alert>{t('launched', { name: state.name })}</Alert>
        <Link href="/platforma/institutii" className="ui-button ui-button--primary">
          {t('backToPlatform')}
        </Link>
      </div>
    );
  }
  return (
    <div className="stack">
      {error && <Alert tone="error">{error}</Alert>}
      <ul className="wizard__checks">
        {checks.map((c) => (
          <li
            key={c.text}
            className={c.ok ? 'wizard__checkline' : 'wizard__checkline wizard__checkline--warn'}
          >
            <span aria-hidden="true">{c.ok ? '✓' : '!'}</span>
            <span>
              {c.text}
              {!c.ok && c.required && <strong> · {t('required')}</strong>}
            </span>
            <button type="button" className="link-button" onClick={() => onGo(c.step)}>
              {t('edit')}
            </button>
          </li>
        ))}
      </ul>
      <Alert>{t('launchInfo')}</Alert>
      <div className="admin-form__actions">
        <Button
          disabled={busy || !ready}
          onClick={async () => {
            if (await run(`/platform/onboarding/${state.id}/launch`, 'POST')) {
              router.push('/platforma/institutii?lansata=1');
            }
          }}
        >
          {busy ? t('launching') : t('launch')}
        </Button>
      </div>
    </div>
  );
}

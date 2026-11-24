'use client';

import { isInRomania, REPORT_LIMITS } from '@sesizo/shared';
import { Alert, Button, CategoryIcon, TextField } from '@sesizo/ui';
import type { LatLng } from '@sesizo/ui/map';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { prepareAntispam, takeAntispam } from '../../../lib/antispam';
import { preparePhoto } from '@sesizo/ui/photo';
import { LocationMap } from './LocationMap';
import { NearbyReports, SupportEmailStep, SupportSent, type NearbyReport } from './NearbyReports';
import { requestSupport, supportErrorKey } from './support-request';

export interface FormCategory {
  id: string;
  name: string;
  examples: string | null;
}

interface Props {
  slug: string;
  categories: FormCategory[];
  mapCenter: { lat: number; lng: number; zoom: number };
  /** „Mă afectează și pe mine” (sesizări similare în apropiere); poate fi oprit de platformă. */
  supporters?: boolean;
  /** Cetățeanul e în cont: emailul contului (nu se mai scrie; sesizarea apare în cont). */
  accountEmail?: string | null;
  /** Numele din contul cetățeanului (completează câmpul „Numele și prenumele”). */
  accountName?: string | null;
  /** Tipul ales deja pe pagina primăriei („Ce poți raporta”). */
  initialCategoryId?: string | null;
}

type FieldError = 'location' | 'category' | 'email';
type SubmitError =
  | 'invalid_photo'
  | 'rate_limited'
  | 'too_large'
  | 'network'
  | 'unknown'
  | 'daily_limit'
  | 'antispam_failed'
  | 'email_failed';
type GpsState = 'idle' | 'locating' | 'denied' | 'unavailable' | 'outside';

interface Photo {
  blob: Blob;
  previewUrl: string;
  processed: boolean;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Ordinea câmpurilor în pagină (pentru lista de erori și focus).
const FIELD_ORDER: FieldError[] = ['location', 'category', 'email'];
const FIELD_ANCHOR: Record<FieldError, string> = {
  location: 'harta',
  category: 'categorie',
  email: 'email',
};

export function ReportForm({
  slug,
  categories,
  mapCenter,
  supporters = true,
  accountEmail = null,
  accountName = null,
  initialCategoryId = null,
}: Props) {
  const t = useTranslations('form');
  const ta = useTranslations('account.form');
  const router = useRouter();

  const [photo, setPhoto] = useState<Photo | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [center, setCenter] = useState<LatLng>({ lat: mapCenter.lat, lng: mapCenter.lng });
  const [location, setLocation] = useState<LatLng | null>(null);
  const [gps, setGps] = useState<GpsState>('idle');
  const [categoryId, setCategoryId] = useState<string | null>(
    categories.some((c) => c.id === initialCategoryId) ? initialCategoryId : null,
  );
  const [errors, setErrors] = useState<Partial<Record<FieldError, true>>>({});
  const [showSummary, setShowSummary] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  // „form” → trimitere (confirmarea se face apoi din email).
  // Pentru o sesizare existentă: „support” (emailul) → „supportSent” (verifică emailul).
  const [phase, setPhase] = useState<'form' | 'support' | 'supportSent'>('form');
  const [nearby, setNearby] = useState<NearbyReport[]>([]);
  const [supportTarget, setSupportTarget] = useState<NearbyReport | null>(null);
  const [supportError, setSupportError] = useState<string | null>(null);
  const [supportEmail, setSupportEmail] = useState('');

  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const submitErrorRef = useRef<HTMLDivElement>(null);

  // Eliberează previzualizarea veche din memorie.
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.previewUrl);
    },
    [photo],
  );

  // Verificarea anti-spam se calculează în fundal, cât timp cetățeanul completează formularul.
  useEffect(() => {
    prepareAntispam();
  }, []);

  // Dacă cetățeanul a permis deja locația (altă dată), o folosim direct, fără întrebări.
  useEffect(() => {
    navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((status) => {
        if (status.state === 'granted') locate();
      })
      .catch(() => undefined);
    // Doar la deschiderea formularului (locate folosește doar funcțiile de setare a stării).
  }, []);

  // Sesizări similare deja trimise în apropiere (aceeași categorie), după ce harta stă pe loc.
  useEffect(() => {
    if (!supporters || !location || !categoryId) {
      setNearby([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const q = new URLSearchParams({
        categoryId,
        lat: location.lat.toFixed(6),
        lng: location.lng.toFixed(6),
      });
      fetch(`/api/public/institutions/${slug}/nearby?${q}`, { signal: controller.signal })
        .then((res) => (res.ok ? (res.json() as Promise<NearbyReport[]>) : []))
        .then(setNearby)
        // Căutarea e doar un ajutor: dacă nu merge, formularul funcționează normal.
        .catch(() => undefined);
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [supporters, location, categoryId, slug]);

  function startSupport(item: NearbyReport) {
    setSupportTarget(item);
    setSupportError(null);
    setPhase('support');
  }

  function backToForm() {
    setSupportTarget(null);
    setPhase('form');
    requestAnimationFrame(() => document.getElementById('nearby-titlu')?.scrollIntoView());
  }

  function clearError(field: FieldError) {
    setErrors((e) => {
      if (!e[field]) return e;
      const next = { ...e };
      delete next[field];
      return next;
    });
  }

  function chooseLocation(c: LatLng) {
    setLocation(c);
    clearError('location');
  }

  function locate() {
    if (!navigator.geolocation) {
      setGps('unavailable');
      return;
    }
    setGps('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (!isInRomania(c.lat, c.lng)) {
          setGps('outside');
          return;
        }
        setGps('idle');
        setCenter(c);
        chooseLocation(c);
      },
      (err) => setGps(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }

  async function onPhotoSelected(file: File | undefined) {
    if (!file) return;
    setPhotoBusy(true);
    setSubmitError(null);
    const prepared = await preparePhoto(file);
    setPhoto({
      blob: prepared.blob,
      previewUrl: URL.createObjectURL(prepared.blob),
      processed: prepared.processed,
    });
    setPhotoBusy(false);
  }

  function validate(form: FormData): Partial<Record<FieldError, true>> {
    const found: Partial<Record<FieldError, true>> = {};
    if (!location) found.location = true;
    if (!categoryId) found.category = true;
    const email = String(form.get('email') ?? '').trim();
    if (!EMAIL.test(email)) found.email = true;
    return found;
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const found = validate(form);
    setErrors(found);
    setSubmitError(null);
    if (Object.keys(found).length > 0) {
      setShowSummary(true);
      // Lista de erori primește focusul: cititorul de ecran o citește, iar pe telefon e vizibilă.
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    setShowSummary(false);

    const body = new FormData();
    body.set('categoryId', categoryId!);
    body.set('lat', String(location!.lat));
    body.set('lng', String(location!.lng));
    for (const field of ['address', 'description', 'name'] as const) {
      const value = String(form.get(field) ?? '').trim();
      if (value) body.set(field, value);
    }
    if (photo) body.set('photo', photo.blob, 'poza.jpg');
    body.set('email', String(form.get('email') ?? '').trim());
    // Câmpul ascuns: completat doar de roboți.
    body.set('website', String(form.get('website') ?? ''));
    await sendReport(body);
  }

  function showError(key: SubmitError) {
    setSubmitError(key);
    requestAnimationFrame(() => submitErrorRef.current?.focus());
  }

  /** „E aceeași problemă”: emailul cu linkul „Confirmă susținerea”. */
  async function sendSupport(item: NearbyReport, email: string) {
    setSubmitting(true);
    setSupportError(null);
    setSupportEmail(email);
    const result = await requestSupport(slug, item.code, email);
    setSubmitting(false);
    if (result === 'sent') setPhase('supportSent');
    else setSupportError(t(supportErrorKey(result)));
  }

  async function sendReport(body: FormData) {
    setSubmitting(true);
    try {
      // Verificarea anti-spam (calculată în fundal cât timp s-a completat formularul).
      body.set('altcha', await takeAntispam());
      const res = await fetch(`/api/public/institutions/${slug}/reports`, { method: 'POST', body });
      if (res.status === 201) {
        const created = (await res.json()) as { code: string; trackingToken: string };
        router.push(
          `/${slug}/sesizare-trimisa?nr=${encodeURIComponent(created.code)}&t=${encodeURIComponent(created.trackingToken)}`,
        );
        return;
      }
      const errorBody = (await res.json().catch(() => ({}))) as { code?: string };
      const key: SubmitError =
        errorBody.code === 'daily_limit'
          ? 'daily_limit'
          : errorBody.code === 'antispam_failed'
            ? 'antispam_failed'
            : res.status === 429
              ? 'rate_limited'
              : res.status === 413
                ? 'too_large'
                : errorBody.code === 'invalid_photo'
                  ? 'invalid_photo'
                  : 'unknown';
      showError(key);
    } catch {
      showError('network');
    }
    setSubmitting(false);
  }

  const errorList = FIELD_ORDER.filter((f) => errors[f]);
  // Bara de progres: doar ce e obligatoriu (poza e opțională și nu se numără).
  const [emailFilled, setEmailFilled] = useState(Boolean(accountEmail));
  const progress = [
    { key: 'stepPlace', done: Boolean(location) },
    { key: 'stepType', done: Boolean(categoryId) },
    { key: 'stepEmail', done: emailFilled },
  ] as const;
  const doneCount = progress.filter((p) => p.done).length;
  const missing = [
    !location && t('missingPlace'),
    !categoryId && t('missingType'),
    !emailFilled && t('missingEmail'),
  ].filter(Boolean) as string[];

  return (
    <>
      {phase === 'support' && supportTarget && (
        <SupportEmailStep
          item={supportTarget}
          busy={submitting}
          error={supportError}
          defaultEmail={supportEmail}
          onSubmit={(email) => void sendSupport(supportTarget, email)}
          onBack={backToForm}
        />
      )}
      {phase === 'supportSent' && <SupportSent email={supportEmail} onBack={backToForm} />}
      <form
        method="post"
        className="report-form stack"
        onSubmit={onSubmit}
        noValidate
        hidden={phase !== 'form'}
      >
        {showSummary && errorList.length > 0 && (
          <div ref={summaryRef} tabIndex={-1} className="error-summary" role="alert">
            <p className="error-summary__title">
              <span aria-hidden="true" className="error-summary__icon">
                !
              </span>
              {t('errorSummary', { count: errorList.length })}
            </p>
            <ul>
              {errorList.map((f) => (
                <li key={f}>
                  <a href={`#${FIELD_ANCHOR[f]}`}>{t(`errors.${f}`)}</a>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="form-progress" aria-label={t('progressLabel')} role="group">
          <div className="form-progress__head">
            <span className="form-progress__count">{t('progressCount', { done: doneCount })}</span>
          </div>
          <span className="form-progress__track" aria-hidden="true">
            <span className="form-progress__fill" style={{ width: `${(doneCount / 3) * 100}%` }} />
          </span>
          <ol className="form-progress__steps">
            {progress.map((p) => (
              <li
                key={p.key}
                className={
                  p.done ? 'form-progress__step form-progress__step--done' : 'form-progress__step'
                }
              >
                <span className="form-progress__dot" aria-hidden="true">
                  {p.done ? '✓' : ''}
                </span>
                <span className="ui-visually-hidden">
                  {p.done ? t('stepDone', { step: t(p.key) }) : t('stepTodo', { step: t(p.key) })}
                </span>
                <span aria-hidden="true">{t(p.key)}</span>
              </li>
            ))}
          </ol>
        </div>

        {/* 1 · Poză */}
        <section className="form-section" aria-labelledby="poza-titlu">
          <h2 id="poza-titlu" className="form-section__title">
            {t('photoLegend')}
          </h2>
          {photo ? (
            <div className="photo-card">
              <img
                src={photo.previewUrl}
                alt={t('photoPreviewAlt')}
                className="photo-card__thumb"
              />
              <div className="photo-card__text">
                <p className="photo-card__title">{t('photoAdded')}</p>
                {photo.processed && <p className="muted">{t('photoPrivacy')}</p>}
              </div>
              <div className="photo-card__actions">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => galleryInput.current?.click()}
                >
                  {t('photoChange')}
                </button>
                <button type="button" className="link-button" onClick={() => setPhoto(null)}>
                  {t('photoRemove')}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="photo-buttons">
                <button
                  type="button"
                  className="photo-button photo-button--primary"
                  onClick={() => cameraInput.current?.click()}
                  disabled={photoBusy}
                >
                  <CameraIcon />
                  {t('takePhoto')}
                </button>
                <button
                  type="button"
                  className="photo-button"
                  onClick={() => galleryInput.current?.click()}
                  disabled={photoBusy}
                >
                  <GalleryIcon />
                  {t('fromGallery')}
                </button>
              </div>
              <p className="muted" role="status">
                {photoBusy ? t('photoProcessing') : t('photoHint')}
              </p>
            </>
          )}
          {/* Câmpurile reale de fișier sunt ascunse; se folosesc prin butoanele de mai sus. */}
          <input
            ref={cameraInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="ui-visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="photo-camera"
            onChange={(e) => void onPhotoSelected(e.target.files?.[0])}
          />
          <input
            ref={galleryInput}
            type="file"
            accept="image/*"
            className="ui-visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="photo-gallery"
            onChange={(e) => void onPhotoSelected(e.target.files?.[0])}
          />
        </section>

        {/* 2 · Locație */}
        <section className="form-section" aria-labelledby="locatie-titlu" id="harta">
          <h2 id="locatie-titlu" className="form-section__title">
            {t('locationLegend')}
          </h2>
          {(gps === 'denied' || gps === 'unavailable' || gps === 'outside') && (
            <div className="warning-box" role="status">
              <p className="warning-box__title">{t('gpsDeniedTitle')}</p>
              <p>
                {gps === 'denied'
                  ? t('gpsDeniedText')
                  : gps === 'outside'
                    ? t('gpsOutsideText')
                    : t('gpsUnavailableText')}
              </p>
            </div>
          )}
          <div className={errors.location ? 'map-wrap map-wrap--error' : 'map-wrap'}>
            <LocationMap
              center={center}
              zoom={mapCenter.zoom}
              label={t('mapLabel')}
              onCenterChange={chooseLocation}
            />
          </div>
          <p className={location ? 'location-status location-status--ok' : 'muted'} role="status">
            {location ? t('locationSet') : t('locationHelp')}
          </p>
          {errors.location && <p className="field-error">{t('errors.location')}</p>}
          <Button variant="secondary" block onClick={locate} disabled={gps === 'locating'}>
            <TargetIcon />
            {gps === 'locating' ? t('locating') : t('useMyLocation')}
          </Button>
          <TextField
            label={t('address')}
            hint={t('addressHint')}
            name="address"
            maxLength={200}
            autoComplete="street-address"
          />
        </section>

        {/* 3 · Categorie */}
        <fieldset
          className="form-section category-fieldset"
          id="categorie"
          aria-describedby={errors.category ? 'categorie-eroare' : undefined}
        >
          <legend className="form-section__title">{t('categoryLegend')}</legend>
          {errors.category && (
            <p id="categorie-eroare" className="field-error">
              {t('errors.category')}
            </p>
          )}
          <div className="category-grid">
            {categories.map((c, i) => (
              <label key={c.id} className="category-option">
                <input
                  type="radio"
                  name="category"
                  value={c.id}
                  checked={categoryId === c.id}
                  onChange={() => {
                    setCategoryId(c.id);
                    clearError('category');
                  }}
                  className="ui-visually-hidden"
                />
                <span className="category-card">
                  <CategoryIcon name={c.name} index={i} size={20} />
                  <span className="category-card__name">{c.name}</span>
                  {c.examples && <span className="category-card__examples">{c.examples}</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <NearbyReports items={nearby} onSupport={startSupport} />

        {/* Detalii și contact (opționale) */}
        <section className="form-section">
          <div className="ui-field">
            <label htmlFor="descriere" className="ui-field__label">
              {t('description')}
            </label>
            <textarea
              id="descriere"
              name="description"
              className="ui-field__input form-textarea"
              rows={3}
              maxLength={REPORT_LIMITS.descriptionMaxLength}
              placeholder={t('descriptionPlaceholder')}
            />
          </div>
          {/* Numele e opțional: îl vede doar personalul primăriei (din cont, vine completat). */}
          <TextField
            id="nume"
            label={t('name')}
            hint={t('nameHint')}
            name="name"
            autoComplete="name"
            maxLength={100}
            defaultValue={accountName ?? undefined}
          />
          {accountEmail ? (
            <TextField
              id="email"
              label={t('email')}
              hint={ta('loggedInAs', { email: accountEmail })}
              name="email"
              type="email"
              value={accountEmail}
              readOnly
            />
          ) : (
            <TextField
              id="email"
              label={t('email')}
              hint={t('emailHint')}
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              error={errors.email ? t('errors.email') : undefined}
              onChange={(e) => {
                clearError('email');
                setEmailFilled(EMAIL.test(e.target.value.trim()));
              }}
            />
          )}
          {/* Capcană pentru roboți: ascunsă oamenilor (și cititoarelor de ecran), completată de roboți. */}
          <div className="hp-field" aria-hidden="true">
            <label htmlFor="website">Website</label>
            <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
          </div>
        </section>

        {submitError && (
          <div ref={submitErrorRef} tabIndex={-1}>
            <Alert tone="error">{t(`errors.${submitError}`)}</Alert>
          </div>
        )}

        {/* Bara fixă de jos, ca în design: butonul e mereu la îndemână pe telefon. */}
        <div className="submit-bar">
          <Button type="submit" size="large" block disabled={submitting || photoBusy}>
            {submitting ? t('submitting') : t('submit')}
          </Button>
          <p className="submit-bar__note" aria-live="polite">
            {missing.length > 0 ? t('missing', { items: missing.join(', ') }) : t('ready')}
          </p>
        </div>
      </form>
    </>
  );
}

function CameraIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="28"
      height="28"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </svg>
  );
}

function GalleryIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="28"
      height="28"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <path d="M21 17l-5-5-9 8" />
    </svg>
  );
}

function TargetIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  );
}

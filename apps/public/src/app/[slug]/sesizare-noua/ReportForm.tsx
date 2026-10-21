'use client';

import { isInRomania, REPORT_LIMITS } from '@sesizo/shared';
import { Alert, Button, CategoryIcon, TextField } from '@sesizo/ui';
import type { LatLng } from '@sesizo/ui/map';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { prepareAntispam, takeAntispam } from '../../../lib/antispam';
import { preparePhoto } from '@sesizo/ui/photo';
import { CodeStep } from './CodeStep';
import { LocationMap } from './LocationMap';
import { NearbyReports, SupportEmailStep, type NearbyReport } from './NearbyReports';

export interface FormCategory {
  id: string;
  name: string;
  examples: string | null;
}

interface Props {
  slug: string;
  categories: FormCategory[];
  mapCenter: { lat: number; lng: number; zoom: number };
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
  | 'email_failed'
  | 'email_not_verified';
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

export function ReportForm({ slug, categories, mapCenter }: Props) {
  const t = useTranslations('form');
  const router = useRouter();

  const [photo, setPhoto] = useState<Photo | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [center, setCenter] = useState<LatLng>({ lat: mapCenter.lat, lng: mapCenter.lng });
  const [location, setLocation] = useState<LatLng | null>(null);
  const [gps, setGps] = useState<GpsState>('idle');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<FieldError, true>>>({});
  const [showSummary, setShowSummary] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  // Confirmarea emailului: „form” → „code” (codul de 6 cifre) → trimitere.
  // Sau, pentru o sesizare existentă: „support” (emailul) → „code” → susținere.
  const [phase, setPhase] = useState<'form' | 'code' | 'support'>('form');
  const [nearby, setNearby] = useState<NearbyReport[]>([]);
  const [supportTarget, setSupportTarget] = useState<NearbyReport | null>(null);
  const [supportError, setSupportError] = useState<string | null>(null);
  const [verification, setVerification] = useState<{ id: string; email: string } | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeInfo, setCodeInfo] = useState<string | null>(null);
  const emailToken = useRef<{ email: string; token: string } | null>(null);
  const pendingBody = useRef<FormData | null>(null);
  const tc = useTranslations('form.code');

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
    if (!location || !categoryId) {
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
  }, [location, categoryId, slug]);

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
    for (const field of ['address', 'description'] as const) {
      const value = String(form.get(field) ?? '').trim();
      if (value) body.set(field, value);
    }
    if (photo) body.set('photo', photo.blob, 'poza.jpg');
    pendingBody.current = body;

    const email = String(form.get('email') ?? '')
      .trim()
      .toLowerCase();
    // Emailul a fost deja confirmat (ex. a doua încercare după o eroare de rețea): trimitem direct.
    if (emailToken.current?.email === email) {
      await sendReport(emailToken.current.token);
    } else {
      await requestCode(email);
    }
  }

  function showError(key: SubmitError) {
    setSubmitError(key);
    requestAnimationFrame(() => submitErrorRef.current?.focus());
  }

  /** Cere codul de confirmare pe email (după verificarea anti-spam din fundal). */
  async function requestCode(email: string, resend = false) {
    setSubmitting(true);
    setCodeError(null);
    try {
      const altcha = await takeAntispam();
      const res = await fetch(`/api/public/institutions/${slug}/email-verifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, altcha }),
      });
      if (res.status === 201) {
        const { verificationId } = (await res.json()) as { verificationId: string };
        setVerification({ id: verificationId, email });
        setCodeInfo(resend ? tc('resent') : null);
        setPhase('code');
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      const key: SubmitError =
        body.code === 'daily_limit'
          ? 'daily_limit'
          : res.status === 429
            ? 'rate_limited'
            : body.code === 'antispam_failed'
              ? 'antispam_failed'
              : body.code === 'email_failed'
                ? 'email_failed'
                : 'unknown';
      if (phase === 'code') setCodeError(t(`errors.${key}`));
      else if (phase === 'support') setSupportError(t(`errors.${key}`));
      else showError(key);
    } catch {
      if (phase === 'code') setCodeError(t('errors.network'));
      else if (phase === 'support') setSupportError(t('errors.network'));
      else showError('network');
    } finally {
      setSubmitting(false);
    }
  }

  /** Codul corect → token → trimiterea sesizării. */
  async function confirmCode(code: string) {
    if (!verification) return;
    setSubmitting(true);
    setCodeError(null);
    setCodeInfo(null);
    try {
      const res = await fetch(
        `/api/public/institutions/${slug}/email-verifications/${verification.id}/confirm`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        emailToken?: string;
        code?: string;
        attemptsLeft?: number;
      };
      if (res.ok && body.emailToken) {
        if (supportTarget) {
          await sendSupport(supportTarget, body.emailToken);
          return;
        }
        emailToken.current = { email: verification.email, token: body.emailToken };
        await sendReport(body.emailToken);
        return;
      }
      setCodeError(
        body.code === 'invalid_code'
          ? tc('invalid', { left: body.attemptsLeft ?? 0 })
          : body.code === 'code_expired'
            ? tc('expired')
            : t('errors.unknown'),
      );
    } catch {
      setCodeError(t('errors.network'));
    } finally {
      setSubmitting(false);
    }
  }

  /** „E aceeași problemă”: susținerea sesizării existente, cu emailul abia confirmat. */
  async function sendSupport(item: NearbyReport, token: string) {
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/public/institutions/${slug}/reports/${encodeURIComponent(item.code)}/support`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ emailToken: token }),
        },
      );
      if (res.ok) {
        const done = (await res.json()) as { trackingToken: string };
        router.push(`/${slug}/urmarire/${encodeURIComponent(done.trackingToken)}`);
        return;
      }
      setSupportError(
        res.status === 409
          ? t('nearby.closedMeanwhile')
          : res.status === 429
            ? t('errors.rate_limited')
            : t('errors.unknown'),
      );
    } catch {
      setSupportError(t('errors.network'));
    }
    setPhase('support');
    setSubmitting(false);
  }

  async function sendReport(token: string) {
    const body = pendingBody.current;
    if (!body) return;
    body.set('emailToken', token);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/institutions/${slug}/reports`, { method: 'POST', body });
      if (res.status === 201) {
        const created = (await res.json()) as { code: string; trackingToken: string };
        router.push(
          `/${slug}/sesizare-trimisa?nr=${encodeURIComponent(created.code)}&t=${encodeURIComponent(created.trackingToken)}`,
        );
        return;
      }
      const errorBody = (await res.json().catch(() => ({}))) as { code?: string };
      if (errorBody.code === 'email_not_verified') emailToken.current = null;
      const key: SubmitError =
        errorBody.code === 'daily_limit'
          ? 'daily_limit'
          : errorBody.code === 'email_not_verified'
            ? 'email_not_verified'
            : res.status === 429
              ? 'rate_limited'
              : res.status === 413
                ? 'too_large'
                : errorBody.code === 'invalid_photo'
                  ? 'invalid_photo'
                  : 'unknown';
      setPhase('form');
      showError(key);
    } catch {
      setPhase('form');
      showError('network');
    }
    setSubmitting(false);
  }

  const errorList = FIELD_ORDER.filter((f) => errors[f]);

  return (
    <>
      {phase === 'code' && verification && (
        <CodeStep
          purpose={supportTarget ? 'support' : 'report'}
          email={verification.email}
          busy={submitting}
          error={codeError}
          info={codeInfo}
          onConfirm={(code) => void confirmCode(code)}
          onResend={() => void requestCode(verification.email, true)}
          onChangeEmail={() => {
            setCodeError(null);
            if (supportTarget) {
              setPhase('support');
              return;
            }
            setPhase('form');
            requestAnimationFrame(() => document.getElementById('email')?.focus());
          }}
        />
      )}
      {phase === 'support' && supportTarget && (
        <SupportEmailStep
          item={supportTarget}
          busy={submitting}
          error={supportError}
          defaultEmail={verification?.email ?? ''}
          onSubmit={(email) => {
            setSupportError(null);
            void requestCode(email);
          }}
          onBack={backToForm}
        />
      )}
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
          <TextField
            id="email"
            label={t('email')}
            hint={t('emailHint')}
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            error={errors.email ? t('errors.email') : undefined}
            onChange={() => clearError('email')}
          />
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
          <p className="submit-bar__note">{t('noAccount')}</p>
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

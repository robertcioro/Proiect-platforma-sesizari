'use client';

import { Alert, Button } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { formatWhen, SlotPicker } from '../../programari/SlotPicker';

/** „Mută programarea”: alegi altă zi și oră (aceleași ore libere ca la rezervare). */
export function Reschedule({
  slug,
  token,
  serviceId,
}: {
  slug: string;
  token: string;
  serviceId: string;
}) {
  const t = useTranslations('appointments');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [slot, setSlot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerKey, setPickerKey] = useState(0);

  async function move() {
    if (!slot) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/public/institutions/${slug}/appointments/manage/${token}/reschedule`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ startsAt: slot }),
        },
      );
      if (res.ok) {
        setOpen(false);
        router.replace(`/${slug}/programarea-mea/${token}?gata=mutata`);
        router.refresh();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      if (body.code === 'slot_taken') {
        setSlot(null);
        setPickerKey((k) => k + 1);
        setError(t('errorSlotTaken'));
      } else {
        setError(t(body.code === 'appointment_closed' ? 'errorClosed' : 'errorUnknown'));
      }
    } catch {
      setError(t('errorUnknown'));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button variant="secondary" block onClick={() => setOpen(true)}>
        {t('move')}
      </Button>
    );
  }
  return (
    <section className="ui-card stack" aria-labelledby="muta-titlu">
      <h2 id="muta-titlu">{t('moveTitle')}</h2>
      {error && <Alert tone="error">{error}</Alert>}
      <SlotPicker
        key={pickerKey}
        slug={slug}
        serviceId={serviceId}
        selected={slot}
        onSelect={setSlot}
      />
      {slot && <p className="appointment-chosen">{t('chosen', { when: formatWhen(slot) })}</p>}
      <div className="slot-picker__nav">
        <Button disabled={!slot || busy} onClick={() => void move()}>
          {busy ? t('sending') : t('moveSubmit')}
        </Button>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          {t('back')}
        </Button>
      </div>
    </section>
  );
}

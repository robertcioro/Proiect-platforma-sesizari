'use client';

import { Button, type ButtonProps } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** Buton pentru acțiuni importante: primul click cere confirmare, al doilea execută. */
export function ConfirmButton({
  onConfirm,
  children,
  ...rest
}: ButtonProps & { onConfirm: () => void }) {
  const t = useTranslations('settings');
  const [armed, setArmed] = useState(false);
  return (
    <Button
      {...rest}
      aria-live="polite"
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
          setTimeout(() => setArmed(false), 5000);
        }
      }}
    >
      {armed ? t('confirm') : children}
    </Button>
  );
}

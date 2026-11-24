'use client';

import { Button, type ButtonProps } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/**
 * Buton pentru acțiuni importante: primul click cere confirmare, al doilea execută.
 * `armedVariant`: aspectul cât cere confirmarea (ex. roșu doar atunci, nu tot timpul).
 */
export function ConfirmButton({
  onConfirm,
  children,
  armedVariant,
  ...rest
}: ButtonProps & { onConfirm: () => void; armedVariant?: ButtonProps['variant'] }) {
  const t = useTranslations('settings');
  const [armed, setArmed] = useState(false);
  return (
    <Button
      {...rest}
      {...(armed && armedVariant ? { variant: armedVariant } : {})}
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

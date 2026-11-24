'use client';

import { Button } from '@sesizo/ui';
import { useState, type ReactNode } from 'react';
import { GUIDE_COOKIE } from './guide-cookie';

/** Caseta ghidului: „Am înțeles” o ascunde imediat și ține minte alegerea pe acest dispozitiv (un an). */
export function GuideBox({
  title,
  hideLabel,
  children,
}: {
  title: string;
  hideLabel: string;
  children: ReactNode;
}) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <section className="guide" aria-labelledby="ghid-titlu">
      <h2 id="ghid-titlu" className="guide__title">
        {title}
      </h2>
      {children}
      <Button
        variant="secondary"
        onClick={() => {
          document.cookie = `${GUIDE_COOKIE}=1; path=/; max-age=31536000; samesite=lax`;
          setHidden(true);
        }}
      >
        {hideLabel}
      </Button>
    </section>
  );
}

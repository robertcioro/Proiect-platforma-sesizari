'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

/**
 * Poza „înainte” (de la cetățean) și „după” (de la echipă), suprapuse: glisorul arată mai mult
 * dintr-una sau din cealaltă. Se folosește cu degetul, cu mouse-ul sau cu săgețile tastaturii.
 */
export function BeforeAfter({ beforeSrc, afterSrc }: { beforeSrc: string; afterSrc: string }) {
  const t = useTranslations('tracking');
  const [split, setSplit] = useState(50);
  const id = useId();
  return (
    <div className="before-after">
      <div className="before-after__frame">
        <img src={afterSrc} alt={t('afterPhotoAlt')} className="before-after__img" />
        {/* Poza „înainte” acoperă doar partea din stânga glisorului. */}
        <img
          src={beforeSrc}
          alt={t('photoAlt')}
          className="before-after__img"
          style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
        />
        <span className="before-after__line" style={{ left: `${split}%` }} aria-hidden="true" />
        <span className="before-after__tag before-after__tag--before" aria-hidden="true">
          {t('before')}
        </span>
        <span className="before-after__tag before-after__tag--after" aria-hidden="true">
          {t('after')}
        </span>
      </div>
      <label htmlFor={id} className="before-after__label">
        {t('compare')}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        value={split}
        onChange={(e) => setSplit(Number(e.target.value))}
        aria-valuetext={t('compareValue', { before: split, after: 100 - split })}
        className="before-after__range"
      />
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';

/**
 * O cifră care „crește” de la 0 la valoare când apare pagina. Cititoarele de ecran și cine a
 * cerut mai puțină mișcare primesc direct valoarea finală.
 */
export function CountUp({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const [shown, setShown] = useState(value);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || value === 0) return;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 900);
      setShown(value * (1 - (1 - p) ** 3));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    setShown(0);
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  const fmt = (n: number) =>
    n.toLocaleString('ro-RO', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return (
    <>
      <span aria-hidden="true">{fmt(shown)}</span>
      <span className="ui-visually-hidden">{fmt(value)}</span>
    </>
  );
}

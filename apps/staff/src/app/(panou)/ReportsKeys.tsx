'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Scurtăturile din lista de sesizări: ↓ / j și ↑ / k trec la sesizarea următoare / anterioară,
 * Esc închide detaliul, „/” duce la căutare. Nu fac nimic cât scrii într-un câmp sau cât e
 * deschisă o fereastră (dialog).
 */
export function ReportsKeys({
  links,
  selected,
  closeHref,
}: {
  /** Adresele rândurilor, în ordinea din listă. */
  links: string[];
  /** Poziția sesizării deschise (-1 = niciuna). */
  selected: number;
  closeHref: string;
}) {
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('input, textarea, select, [contenteditable="true"], dialog[open]')) return;
      if (document.querySelector('dialog[open]')) return;
      const go = (i: number) => {
        const href = links[i];
        if (!href) return;
        e.preventDefault();
        router.push(href, { scroll: false });
      };
      if (e.key === 'ArrowDown' || e.key === 'j') go(selected < 0 ? 0 : selected + 1);
      else if (e.key === 'ArrowUp' || e.key === 'k') go(Math.max(0, selected - 1));
      else if (e.key === 'Escape' && selected >= 0) {
        e.preventDefault();
        router.push(closeHref, { scroll: false });
      } else if (e.key === '/') {
        e.preventDefault();
        document.getElementById('cautare')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [links, selected, closeHref, router]);

  return null;
}

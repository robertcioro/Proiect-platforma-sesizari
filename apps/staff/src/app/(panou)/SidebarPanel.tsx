'use client';

import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';

/**
 * Pe telefon, meniul și contul stau ascunse sub butonul „Meniu” (altfel ocupă jumătate de ecran).
 * Pe ecran mare butonul nu se vede, iar meniul e mereu deschis.
 */
export function SidebarPanel({
  children,
  openLabel,
  closeLabel,
}: {
  children: ReactNode;
  openLabel: string;
  closeLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  // După alegerea unei pagini, meniul se închide singur.
  const [shownAt, setShownAt] = useState(pathname);
  if (shownAt !== pathname) {
    setShownAt(pathname);
    setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        className="sidebar__menu-button"
        aria-expanded={open}
        aria-controls="meniu-panou"
        onClick={() => setOpen((o) => !o)}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        >
          {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
        {open ? closeLabel : openLabel}
      </button>
      <div id="meniu-panou" className="sidebar__panel" data-open={open}>
        {children}
      </div>
    </>
  );
}

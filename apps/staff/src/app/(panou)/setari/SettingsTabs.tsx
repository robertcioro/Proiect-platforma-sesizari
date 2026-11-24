'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function SettingsTabs({
  tabs,
  label,
}: {
  tabs: Array<{ href: string; label: string; hint: string }>;
  label: string;
}) {
  const pathname = usePathname();
  const current = tabs.find((tab) => pathname === tab.href);
  return (
    <>
      <nav aria-label={label} className="chips">
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            className="chip"
            aria-current={pathname === tab.href ? 'page' : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {/* O propoziție despre fila deschisă: ce găsești aici, fără să ghicești din nume. */}
      {current && <p className="settings__hint muted">{current.hint}</p>}
    </>
  );
}

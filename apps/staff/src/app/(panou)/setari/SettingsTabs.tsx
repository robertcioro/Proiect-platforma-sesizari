'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function SettingsTabs({
  tabs,
  label,
}: {
  tabs: Array<{ href: string; label: string }>;
  label: string;
}) {
  const pathname = usePathname();
  return (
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
  );
}

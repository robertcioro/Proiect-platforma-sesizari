'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

export interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  /** Alte pagini care țin de aceeași intrare (ex. „/harta” și „/coloane” sunt tot „Sesizări”). */
  also?: string[];
}

/** Meniul lateral: marchează pagina curentă (aria-current), pentru cititoarele de ecran și vizual. */
export function SidebarNav({ items, label }: { items: NavItem[]; label: string }) {
  const pathname = usePathname();
  // Pagina curentă: cea mai specifică potrivire (ex. „/platforma/institutii”, nu „/platforma”;
  // „/harta/puncte” e „Harta orașului”, nu „Sesizări”, deși „/harta” ține de sesizări).
  const matches = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
  const best = items
    .flatMap((i) => [i.href, ...(i.also ?? [])].filter(matches).map((p) => ({ i, p })))
    .sort((a, b) => b.p.length - a.p.length)[0];
  const currentHref = best?.i.href;
  return (
    <nav aria-label={label}>
      <ul className="sidebar__nav">
        {items.map((item) => {
          const current = item.href === currentHref;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                className="sidebar__link"
                aria-current={current ? 'page' : undefined}
              >
                {item.icon}
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

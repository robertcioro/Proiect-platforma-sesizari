import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { getMe } from '../../../lib/api.server';

/** Secțiunea platformei: doar pentru proprietarul platformei (super_admin). */
export default async function PlatformLayout({ children }: { children: ReactNode }) {
  const me = await getMe();
  if (me?.role !== 'super_admin') redirect('/');
  return <div className="stack">{children}</div>;
}

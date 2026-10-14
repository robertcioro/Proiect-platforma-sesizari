'use client';

import { useEffect } from 'react';
import { writeRemembered } from '../../lib/remembered';

/** Ține minte primăria vizitată, ca data viitoare să apară „Continuă la …”. */
export function RememberInstitution({ slug, name }: { slug: string; name: string }) {
  useEffect(() => {
    writeRemembered({ slug, name });
  }, [slug, name]);
  return null;
}

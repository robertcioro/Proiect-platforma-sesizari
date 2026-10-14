'use client';

import { Button } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function LogoutButton({ label }: { label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(
          () => undefined,
        );
        router.replace('/login');
        router.refresh();
      }}
    >
      {label}
    </Button>
  );
}

'use client';

import { useServerConnection } from '@/hooks/useServerConnection';

/** Foundation placeholder: shows whether this page reached the server. */
export function ConnectionBadge() {
  const { status, delayMs } = useServerConnection();
  return (
    <p data-testid="connection-status">
      Server: <strong>{status}</strong>
      {delayMs !== null ? ` · ${delayMs} ms` : ''}
    </p>
  );
}

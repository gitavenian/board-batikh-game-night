import type { Metadata, Viewport } from 'next';
import { DevDiagnostics } from '@/components/play/DevDiagnostics';
import { PlayApp } from '@/components/play/PlayApp';

export const metadata: Metadata = { title: 'Board Batikh — Join' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#08083E' };

/** /play — every phone. */
export default function Page() {
  return (
    <>
      <DevDiagnostics />
      <PlayApp />
    </>
  );
}

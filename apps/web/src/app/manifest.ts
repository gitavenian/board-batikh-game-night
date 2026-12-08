import type { MetadataRoute } from 'next';

/** Home-screen icon + name for phones ("Add to Home Screen"). Icons are generated from the logo (local, git-ignored). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Board Batikh',
    short_name: 'Board Batikh',
    start_url: '/play',
    display: 'standalone',
    background_color: '#08083E',
    theme_color: '#08083E',
    icons: [
      { src: '/images/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/images/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}

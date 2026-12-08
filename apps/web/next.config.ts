import type { NextConfig } from 'next';

// LAN testing (scripts/run-lan.mjs sets BB_LAN_HOST to the laptop's private Wi-Fi address): lets phones
// on that address load the dev server's assets. Unset → localhost only (Next's default).
const lanHost = process.env.BB_LAN_HOST?.trim();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The dev-only "N" button sits over the phone screens' bottom corner; not part of the app.
  devIndicators: false,
  ...(lanHost ? { allowedDevOrigins: [lanHost] } : {}),
};

export default nextConfig;

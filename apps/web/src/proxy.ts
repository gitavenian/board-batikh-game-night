import { NextResponse, type NextRequest } from 'next/server';
import { isLaptopHost } from '@/lib/laptop-host';

/**
 * Laptop-only pages (design.md Topic 9/10, laptop mode): `/host` and `/admin` are served only when
 * the page is opened as localhost on the laptop itself. From any other address (a phone on the
 * Wi-Fi in LAN testing) they answer 404, so the sign-in page is not even shown there.
 * This is defence in depth: the game server independently refuses host sign-in, host sockets and
 * admin access unless the TCP connection comes from the laptop's loopback address.
 */
export function proxy(request: NextRequest) {
  if (isLaptopHost(request.headers.get('host'))) return NextResponse.next();
  return new NextResponse('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

export const config = {
  matcher: ['/host', '/host/:path*', '/admin', '/admin/:path*', '/hostcheck', '/hostcheck/:path*'],
};

'use client';

import { DIAGNOSTIC_EVENTS, SERVER_EVENTS, type PongPayload } from '@board-batikh/shared';
import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { serverUrl } from '@/lib/server-url';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

/** Opens the Socket.IO connection and measures round-trip delay with ping/pong. */
export function useServerConnection(): { status: ConnectionStatus; delayMs: number | null } {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [delayMs, setDelayMs] = useState<number | null>(null);

  useEffect(() => {
    const socket = io(serverUrl(), { path: '/socket.io', transports: ['websocket'] });
    const ping = () => socket.emit(DIAGNOSTIC_EVENTS.ping, { clientSentAt: Date.now() });

    socket.on('connect', () => {
      setStatus('connected');
      ping();
    });
    socket.on('disconnect', () => setStatus('disconnected'));
    socket.on('connect_error', () => setStatus('disconnected'));
    socket.on(SERVER_EVENTS.pong, (pong: PongPayload) => setDelayMs(Date.now() - pong.clientSentAt));

    const interval = setInterval(() => {
      if (socket.connected) ping();
    }, 5000);

    return () => {
      clearInterval(interval);
      socket.disconnect();
    };
  }, []);

  return { status, delayMs };
}

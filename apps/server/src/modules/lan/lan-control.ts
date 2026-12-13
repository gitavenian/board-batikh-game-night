import type { LanGate } from './lan-gate';

/** IPC messages between scripts/run-lan.mjs (parent) and the game server (child). */
export type LanGateCommand = { type: 'lan-gate'; action: 'close' | 'open' };
export type LanGateAck =
  | { type: 'lan-gate'; state: 'ready' }
  | { type: 'lan-gate'; state: 'open' }
  | { type: 'lan-gate'; state: 'closed'; cut: number; pause: string }
  | { type: 'lan-gate'; state: 'error'; action: 'close' | 'open'; message: string };

export interface IpcChannel {
  send?: (message: unknown) => unknown;
  connected?: boolean;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'disconnect', listener: () => void): unknown;
}

export interface LanControlDeps {
  gate: Pick<LanGate, 'open' | 'close' | 'isOpen' | 'ip' | 'port'>;
  /** Pauses the running game (LanPauseService.pauseForNetwork); its failure never keeps the gate open. */
  pause: () => Promise<string>;
  log: (line: string) => void;
}

const isCommand = (m: unknown): m is LanGateCommand =>
  typeof m === 'object' && m !== null && (m as { type?: unknown }).type === 'lan-gate' && ((m as { action?: unknown }).action === 'close' || (m as { action?: unknown }).action === 'open');

/**
 * Closes the gate (phones cut off FIRST), then pauses the running game. Resolves the ack.
 */
export async function closeGate(deps: LanControlDeps): Promise<LanGateAck> {
  let cut: number;
  try {
    cut = await deps.gate.close();
  } catch (error) {
    return { type: 'lan-gate', state: 'error', action: 'close', message: (error as Error).message };
  }
  let pause: string;
  try {
    pause = await deps.pause();
  } catch (error) {
    pause = `failed: ${(error as Error).name}`;
  }
  deps.log(`LAN gate closed (${deps.gate.ip}:${deps.gate.port}) — ${cut} phone connection(s) cut off; game: ${pause}`);
  return { type: 'lan-gate', state: 'closed', cut, pause };
}

/**
 * Wires the gate to the launcher's IPC channel. Without a channel (`pnpm dev` via nest --watch, or a
 * manual start) the gate simply opens now — still bound only to the validated private address.
 * With a channel the gate waits CLOSED until the launcher sends `open` (after a fresh network check);
 * if the launcher goes away (channel disconnect) the gate closes for good — nobody guards it any more.
 */
export async function attachLanControl(channel: IpcChannel | null, deps: LanControlDeps): Promise<'ipc' | 'standalone'> {
  if (!channel || typeof channel.send !== 'function') {
    await deps.gate.open();
    deps.log(`LAN gate open on ${deps.gate.ip}:${deps.gate.port} (no launcher control channel)`);
    return 'standalone';
  }
  const send = (ack: LanGateAck) => {
    try {
      if (channel.connected !== false) channel.send?.(ack);
    } catch {
      /* launcher gone */
    }
  };
  let orphaned = false;
  let queue: Promise<unknown> = Promise.resolve();
  const run = (fn: () => Promise<void>) => {
    queue = queue.then(fn, fn);
    return queue;
  };
  channel.on('message', (message) => {
    if (!isCommand(message)) return;
    void run(async () => {
      if (message.action === 'close') {
        send(await closeGate(deps));
        return;
      }
      if (orphaned) {
        send({ type: 'lan-gate', state: 'error', action: 'open', message: 'launcher control channel lost' });
        return;
      }
      try {
        await deps.gate.open();
        deps.log(`LAN gate open on ${deps.gate.ip}:${deps.gate.port}`);
        send({ type: 'lan-gate', state: 'open' });
      } catch (error) {
        send({ type: 'lan-gate', state: 'error', action: 'open', message: (error as Error).message });
      }
    });
  });
  channel.on('disconnect', () => {
    orphaned = true;
    void run(async () => {
      if (deps.gate.isOpen) await closeGate(deps);
      deps.log('LAN launcher control channel lost — gate closed for good (laptop still works on localhost)');
    });
  });
  send({ type: 'lan-gate', state: 'ready' });
  return 'ipc';
}

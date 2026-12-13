import 'reflect-metadata';
import type { Server as HttpServer } from 'node:http';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AppConfigService } from './config/app-config.service';
import { describeMongoServer, describeTarget } from './config/database-target';
import { isLoopback } from './modules/auth/request-security';
import { attachLanControl, type IpcChannel } from './modules/lan/lan-control';
import { LanGate } from './modules/lan/lan-gate';
import { LanPauseService } from './modules/lan/lan-pause.service';
import { CorsIoAdapter } from './modules/realtime/cors-io.adapter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(AppConfigService);
  const origins = config.get('WEB_ORIGINS');

  // LAN mode (scripts/run-lan.mjs, P1-5): phones reach the server only through the LAN gate on the
  // approved private address; the server itself must stay on loopback. Checked before listening.
  const gateIp = process.env.BB_LAN_GATE_IP?.trim();
  const host = config.get('SERVER_HOST');
  const port = config.get('SERVER_PORT');
  let gate: LanGate | null = null;
  if (gateIp) {
    if (!isLoopback(host)) throw new Error(`BB_LAN_GATE_IP needs SERVER_HOST=127.0.0.1 (got ${host})`);
    if (config.get('NIGHT_MODE') !== 'laptop') throw new Error('BB_LAN_GATE_IP is only allowed in laptop mode');
    gate = new LanGate({ ip: gateIp, port, target: app.getHttpServer() as HttpServer }); // throws unless private IPv4
  }

  // Credentials are allowed only for the configured origins (host cookie); every other origin is refused.
  app.enableCors({ origin: origins, credentials: true });
  app.useWebSocketAdapter(new CorsIoAdapter(app, origins));
  app.enableShutdownHooks();

  await app.listen(port, host);

  const logger = new Logger('Bootstrap');
  logger.log(`Board Batikh server on http://${host}:${port} (mode=${config.get('NIGHT_MODE')})`);
  // Server address without credentials or query options; the data set is shown explicitly.
  logger.log(
    `MongoDB: ${describeMongoServer(config.get('MONGODB_URI'))} · DATA: ${describeTarget({ kind: config.get('DATABASE_KIND'), dbName: config.get('MONGODB_DB') })}`,
  );

  if (gate) {
    const lanLogger = new Logger('LanGate');
    const pauser = app.get(LanPauseService);
    const deps = { gate, pause: () => pauser.pauseForNetwork(), log: (line: string) => lanLogger.log(line) };
    const channel = typeof process.send === 'function' ? (process as unknown as IpcChannel) : null;
    const mode = await attachLanControl(channel, deps);
    lanLogger.log(mode === 'ipc' ? `LAN gate ${gate.ip}:${gate.port} ready — closed until the launcher verifies the network` : `LAN gate ${gate.ip}:${gate.port} (standalone)`);
    // shutting down: cut the phones off first (no game pause here — a restart restores the game paused anyway)
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void gate?.close());
  }
}

bootstrap().catch((error: unknown) => {
  // e.g. the index guard refused to start. Details were already logged; exit with a failure code.
  new Logger('Bootstrap').error(`Server did not start: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  process.exit(1);
});

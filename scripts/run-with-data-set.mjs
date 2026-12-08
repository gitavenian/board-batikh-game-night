#!/usr/bin/env node
/**
 * Runs a command with DATA_SET set for that run only (works in PowerShell, cmd and bash, no extra
 * dependency). Used by: pnpm dev:real · pnpm start:real · pnpm db:indexes:real
 *
 *   node scripts/run-with-data-set.mjs <synthetic|real> <command...>
 *
 * A variable set here beats apps/server/.env, so .env can stay on the safe default (synthetic).
 */
import { spawn } from 'node:child_process';

const [dataSet, ...command] = process.argv.slice(2);
if (!['synthetic', 'real'].includes(dataSet ?? '') || command.length === 0) {
  console.error('Usage: node scripts/run-with-data-set.mjs <synthetic|real> <command...>');
  process.exit(2);
}
if (process.env.MONGODB_TEST_DB || process.env.VITEST) {
  console.error('Refusing: DATA_SET commands are not allowed inside automated tests.');
  process.exit(2);
}

// The arguments are joined into one shell command line: quote every argument that contains spaces or
// shell characters, so a folder path containing spaces stays ONE argument (fixed 2026-12-08).
// Arguments that are already wrapped in double quotes are passed through unchanged.
const quote = (arg) => (/^[\w@%+=:,./\\-]+$/.test(arg) || /^".*"$/s.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`);
const commandLine = command.map(quote).join(' ');

const label = dataSet === 'real' ? 'REAL data → board_batikh' : 'SYNTHETIC data → board_batikh_dev';
console.log(`▶ DATA_SET=${dataSet} (${label}) — ${commandLine}`);

const child = spawn(commandLine, {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, DATA_SET: dataSet },
});
// Ctrl+C reaches the child directly; wait for it to finish instead of exiting first.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => undefined);
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
child.on('error', (error) => {
  console.error(`Could not start "${command.join(' ')}": ${error.message}`);
  process.exit(1);
});

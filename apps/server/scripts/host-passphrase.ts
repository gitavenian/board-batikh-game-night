/**
 * Creates the host/admin passphrase hash for the environment (decided 2026-12-08).
 *
 *   pnpm host:passphrase      → asks for the passphrase twice (not shown), prints ONE line:
 *                               HOST_PASSPHRASE_HASH=scrypt$...
 *
 * Put that line in apps/server/.env (git-ignored). The passphrase itself is never written anywhere.
 */
import { createInterface } from 'node:readline';
import { hashPassphrase } from '../src/modules/auth/passphrase';

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let prompted = false;
    out._writeToOutput = (s: string) => {
      if (!prompted) {
        out.output.write(s);
        prompted = true;
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main(): Promise<void> {
  const first = await ask('Host passphrase (at least 12 characters, hidden): ');
  const second = await ask('Repeat it: ');
  if (first !== second) throw new Error('The two entries differ — nothing created');
  process.stdout.write(`HOST_PASSPHRASE_HASH=${await hashPassphrase(first)}\n`);
}

main().catch((error: unknown) => {
  console.error(`host:passphrase FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

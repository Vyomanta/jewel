import { createServer } from 'vite';
import path from 'node:path';

const script = process.argv[2];
if (!script) {
  console.error('Usage: node scripts/utilities/run-ts.mjs <script.ts> [args...]');
  process.exit(1);
}

// Shift argv so the target script sees its own args in process.argv.slice(2).
process.argv = [process.argv[0], path.resolve(script), ...process.argv.slice(3)];

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});
try {
  await server.ssrLoadModule(path.resolve(script));
} finally {
  await server.close();
}

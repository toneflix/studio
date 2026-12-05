import { copyFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

/** Bundles the main process, with the bridge's sources, into one file next to the REAPER script it installs. */
await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  conditions: ['@toneflix/source'],
  external: ['electron', 'abletonlink'],
  // Bundled CommonJS packages such as ws still call require
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  logLevel: 'warning',
});

mkdirSync('reaper', { recursive: true });
copyFileSync('../bridge/reaper/toneflix-sync.lua', 'reaper/toneflix-sync.lua');

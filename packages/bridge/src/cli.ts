#!/usr/bin/env node
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BRIDGE_PORT } from '@toneflix/studio-sync';
import { Bridge } from './bridge.ts';
import { LinkModule } from './link.ts';
import { ReaperModule, reaperResourcePath } from './reaper.ts';

const HELP = `Toneflix Studio bridge: links the web studio to Ableton Link and REAPER on this computer.

Usage: toneflix-bridge [options]
       toneflix-bridge install-reaper [--reaper-dir <path>]

  install-reaper     Copy the REAPER sync script into REAPER's Scripts folder
  --port <n>         Port to listen on (${BRIDGE_PORT})
  --origin <url>     Also let pages from this origin connect, like https://studio.example.com (repeatable)
  --any-origin       Let any web page connect (testing only)
  --reaper-dir <p>   REAPER's resource folder, for portable installs (${reaperResourcePath()})
  --no-reaper        Leave REAPER sync off
  --help             Show this
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: 'string' },
    'reaper-dir': { type: 'string' },
    'no-reaper': { type: 'boolean' },
    origin: { type: 'string', multiple: true },
    'any-origin': { type: 'boolean' },
    help: { type: 'boolean' },
  },
});

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const resources = values['reaper-dir'] ?? reaperResourcePath();

if (positionals[0] === 'install-reaper') {
  const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'reaper', 'toneflix-sync.lua');
  const folder = join(resources, 'Scripts', 'Toneflix Studio');

  mkdirSync(folder, { recursive: true });
  copyFileSync(script, join(folder, 'toneflix-sync.lua'));
  console.log(`Copied the sync script to ${join(folder, 'toneflix-sync.lua')}.
In REAPER, open Actions > Show action list > New action > Load ReaScript, and pick it.`);
  process.exit(0);
}

const log = (line: string) => console.log(`[${new Date().toLocaleTimeString()}] ${line}`);
const { version } = createRequire(import.meta.url)('../package.json') as { version: string };
const link = new LinkModule(undefined, log);
const reaper = values['no-reaper'] ? null : new ReaperModule({ dir: join(resources, 'toneflix-sync'), log });

const bridge = await Bridge.start({
  port: values.port ? Number(values.port) : undefined,
  origins: values.origin,
  anyOrigin: values['any-origin'],
  modules: reaper ? [link, reaper] : [link],
  version,
  log,
}).catch((error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${values.port ?? BRIDGE_PORT} is in use; is the bridge already running?` : error.message);
  process.exit(1);
});

log(`Toneflix Studio bridge ${version} on ws://127.0.0.1:${bridge.port}`);
log(link.availability.available ? 'Ableton Link: ready' : `Ableton Link: off. ${link.availability.reason}`);
log(reaper ? `REAPER: waiting for the sync script (toneflix-bridge install-reaper puts it in REAPER's Scripts folder)` : 'REAPER: off');

const stop = async () => {
  await bridge.close();
  process.exit(0);
};

process.on('SIGINT', stop);
process.on('SIGTERM', stop);

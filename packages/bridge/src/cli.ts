#!/usr/bin/env node
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { BRIDGE_PORT } from '@toneflix/studio-sync';
import { Bridge } from './bridge.ts';
import { LinkModule } from './link.ts';

const HELP = `Toneflix Studio bridge: links the web studio to Ableton Link and REAPER on this computer.

Usage: toneflix-bridge [options]

  --port <n>        Port to listen on (${BRIDGE_PORT})
  --origin <url>    Also let pages from this origin connect, like https://studio.example.com (repeatable)
  --any-origin      Let any web page connect (testing only)
  --help            Show this
`;

const { values } = parseArgs({
  options: {
    port: { type: 'string' },
    origin: { type: 'string', multiple: true },
    'any-origin': { type: 'boolean' },
    help: { type: 'boolean' },
  },
});

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const log = (line: string) => console.log(`[${new Date().toLocaleTimeString()}] ${line}`);
const { version } = createRequire(import.meta.url)('../package.json') as { version: string };
const link = new LinkModule(undefined, log);

const bridge = await Bridge.start({
  port: values.port ? Number(values.port) : undefined,
  origins: values.origin,
  anyOrigin: values['any-origin'],
  modules: [link],
  version,
  log,
}).catch((error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${values.port ?? BRIDGE_PORT} is in use; is the bridge already running?` : error.message);
  process.exit(1);
});

log(`Toneflix Studio bridge ${version} on ws://127.0.0.1:${bridge.port}`);
log(link.availability.available ? 'Ableton Link: ready' : `Ableton Link: off. ${link.availability.reason}`);

const stop = async () => {
  await bridge.close();
  process.exit(0);
};

process.on('SIGINT', stop);
process.on('SIGTERM', stop);

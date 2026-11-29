import { resolve } from 'node:path';

export const cli = resolve(process.env.MSTACK_PI_CLI ?? 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js');

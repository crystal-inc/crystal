// Support script for processGroup.test.ts: stands in for the WDIO launcher. It starts a
// detached process group the way startAuthStack starts the API server, optionally arms the
// exit guard, reports the group id, and then exits WITHOUT stopping it — as the launcher
// does when Ctrl-C ends a run before onComplete.
import { spawn } from 'node:child_process';

import { killProcessGroupOnExit } from '../../../services/authStack/processGroup.ts';

const child = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
if (child.pid === undefined) throw new Error('sleep did not start');
if (process.argv.includes('--armed')) killProcessGroupOnExit(child.pid);
process.stdout.write(`${child.pid}\n`, () => process.exit(0));

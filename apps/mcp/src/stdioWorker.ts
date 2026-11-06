import { startStdio } from './stdio.js';

const [, , connectionPath, mode] = process.argv;
if (!connectionPath) {
  process.stderr.write('Crystal MCP worker has no connection configuration.\n');
  process.exit(1);
}
void startStdio(connectionPath, {
  worker: true,
  standby: mode === '--standby',
}).catch(() => {
  process.stderr.write('Crystal MCP worker startup failed.\n');
  process.exit(1);
});

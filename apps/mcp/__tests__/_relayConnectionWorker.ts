import { once } from 'node:events';
import { acquireLocalRelay } from '../src/localRelayConnection.js';

const closed = once(process.stdin, 'end');
process.stdin.resume();
process.stdout.write(JSON.stringify({ phase: 'started' }) + '\n');
const relay = await acquireLocalRelay(
  process.argv[2]!,
  async () => {},
  JSON.parse(process.argv[3]!),
);
process.stdout.write(
  JSON.stringify({ phase: 'ready', origin: relay.origin, owned: relay.owned }) +
    '\n',
);
await closed;
await relay.close();

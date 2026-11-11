import { readFileSync } from 'node:fs';
try {
  const [kind, requested] = process.argv.slice(2);
  const text = readFileSync(0, 'utf8');
  if (text.length > 8192) throw Error();
  const receipt = JSON.parse(text);
  const time = new Date(receipt?.at).getTime();
  if (
    !['daily', 'predeploy'].includes(kind) ||
    receipt?.kind !== kind ||
    (kind === 'predeploy' && receipt.skipped) ||
    !/^[a-f0-9]{64}$/.test(receipt?.snapshotId) ||
    !/^\d+$/.test(requested) ||
    !Number.isFinite(time) ||
    time < Number(requested) * 1000 ||
    time > Date.now() + 1000
  )
    throw Error();
  process.stdout.write(receipt.snapshotId + '\n');
} catch {
  process.stderr.write('A fresh verified backup receipt was not confirmed.\n');
  process.exitCode = 1;
}

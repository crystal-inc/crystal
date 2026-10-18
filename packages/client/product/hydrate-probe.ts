import { readFileSync } from 'node:fs';
import { WorkspaceDoc } from '@repo/workspace';
const file = process.argv[2]!;
const bytes = new Uint8Array(readFileSync(file));
const t0 = performance.now();
const doc = await WorkspaceDoc.createEphemeralFromSnapshot({ workspaceId: 'probe', update: bytes, revision: '' });
const n = doc.getPages().reduce((s, p) => s + p.sceneGraph.getAllNodes().size, 0);
console.log([...((globalThis as any).__DBG7 ?? new Map())].map(([k,v]) => v.join(" ") + " " + k).join("\n"));
console.log(file.split('/').pop(), (bytes.length / 1048576).toFixed(1) + ' MiB', n + ' nodes', ((performance.now() - t0) / 1000).toFixed(1) + ' s', (process.memoryUsage().rss / 1048576).toFixed(0) + ' MB rss');

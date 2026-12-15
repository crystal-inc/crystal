import assert from 'node:assert/strict';
import { test } from 'vitest';
import { isInstallationWorker } from '../src/retireOlderWorker.js';

const connection =
  '/Users/someone/Library/Application Support/com.crystal.design.dev.s0/mcp/connection.json';
const node =
  '/Users/someone/Library/Application Support/com.crystal.design/runtimes/node/26.13.1/aarch64/bin/node';
const worker = '/var/folders/d1/xyz/T/crystal-mcp-worker-8puy1v/mcp-worker.mjs';

test('only a stdio worker staged for this installation’s connection file may be ended', () => {
  for (const [command, expected] of [
    [`${node} ${worker} ${connection}`, true],
    [`${node} ${worker} ${connection} --standby`, true],
    // The bridge an agent app talks to, and the desktop's own helper.
    [
      `${node} /Applications/Crystal 3011.app/Contents/Resources/local-ai/mcp.mjs --stdio --connection ${connection}`,
      false,
    ],
    [
      `${node} /Applications/Crystal 3011.app/Contents/Resources/local-ai/mcp.mjs --native`,
      false,
    ],
    // Another installation's worker.
    [`${node} ${worker} ${connection.replace('dev.s0', 'dev.s1')}`, false],
    [`${node} ${worker} ${connection}.other`, false],
    // A script of that name outside a staged worker directory.
    [`${node} /tmp/elsewhere/mcp-worker.mjs ${connection}`, false],
  ] as const)
    assert.equal(
      isInstallationWorker(command, [connection]),
      expected,
      command,
    );
});

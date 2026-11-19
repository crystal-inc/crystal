import { createWriteStream, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** Local numeric capture for a manually exercised dev session. */
export function agentCanvasCapture(): Plugin {
  return {
    name: 'crystal-agent-canvas-capture',
    apply: 'serve',
    configureServer(server) {
      if (process.env.VITE_CRYSTAL_AGENT_CANVAS_CAPTURE !== '1') return;
      const file = join(
        mkdtempSync(join(tmpdir(), 'crystal-agent-canvas-')),
        'timing.ndjson',
      );
      const output = createWriteStream(file, { flags: 'wx', mode: 0o600 });
      output.on('error', (error) => server.config.logger.error(error.message));
      server.config.logger.info('[agent canvas capture] ' + file);
      server.ws.on('crystal:agent-canvas-capture', (packet) => {
        if (packet?.version !== 1 || !Number.isSafeInteger(packet.seq)) return;
        const line = JSON.stringify(packet);
        if (line.length < 512 * 1024) output.write(line + '\n');
      });
      server.httpServer?.once('close', () => output.end());
    },
  };
}

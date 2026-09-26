import { createServer } from 'node:net';

export async function requireFreePort(port) {
  // On macOS a wildcard bind can succeed while a loopback listener already
  // owns this port. Probe the exact addresses Fastify/Vite use for localhost.
  for (const host of ['127.0.0.1', '::1']) {
    const probe = createServer();
    await new Promise((resolvePort, reject) => {
      probe.once('error', (error) =>
        reject(
          error.code === 'EADDRINUSE'
            ? new Error(
                `Port ${port} is occupied on ${host}. Stop the existing dev session (Ctrl+C), then run pnpm native:dev again.`,
              )
            : error,
        ),
      );
      probe.listen({ port, host }, () => probe.close(resolvePort));
    });
  }
}

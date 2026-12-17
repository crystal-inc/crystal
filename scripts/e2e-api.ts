/**
 * The API server's E2E port is fixed and configurable, not randomly assigned like the
 * container ports in services/authStack: the web build bakes VITE_API_URL into its static
 * output before WDIO starts, so the port has to be known ahead of the build. The default
 * sits outside the ports already claimed by the ordinary dev server (3001), native:dev:local
 * (3011), and the plan-1 manual auth-stack runs (3099).
 */
export const DEFAULT_E2E_API_PORT = 3021;

export interface E2EApiServer {
  readonly port: number;
  readonly origin: string;
}

export function resolveE2EApiServer(
  env: Readonly<Record<string, string | undefined>> = process.env,
): E2EApiServer {
  const rawPort = env.CRYSTAL_E2E_API_PORT;
  const port = rawPort === undefined ? DEFAULT_E2E_API_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(
      `CRYSTAL_E2E_API_PORT must be an integer between 1 and 65535; received ${JSON.stringify(rawPort)}`,
    );
  }
  // `localhost`, not 127.0.0.1: matches the web E2E origin (webServer.ts) so the browser,
  // the built VITE_API_URL, and the server's API_PUBLIC_ORIGIN setting all agree on one
  // hostname rather than treating 127.0.0.1 and localhost as two different origins.
  return { port, origin: `http://localhost:${port}` };
}

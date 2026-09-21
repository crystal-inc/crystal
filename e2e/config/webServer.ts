export const DEFAULT_WEB_E2E_PORT = 4173;

export interface WebE2EServer {
  readonly port: number;
  readonly baseUrl: string;
}

export function resolveWebE2EServer(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WebE2EServer {
  const rawPort = env.CRYSTAL_E2E_WEB_PORT;
  const port = rawPort === undefined ? DEFAULT_WEB_E2E_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(
      `CRYSTAL_E2E_WEB_PORT must be an integer between 1 and 65535; received ${JSON.stringify(rawPort)}`,
    );
  }
  // localhost, not 127.0.0.1: the server's origin policy (origin-policy.ts, exactOrigins)
  // admits `http:` only for hostname `localhost`, so 127.0.0.1 would be rejected as the
  // login request's origin once this page starts signing in against a real server.
  return { port, baseUrl: `http://localhost:${port}` };
}

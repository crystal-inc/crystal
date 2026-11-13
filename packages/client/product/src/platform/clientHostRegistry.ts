import type { ClientHost } from './ClientHost';

let installedHost: ClientHost | null = null;

export function installClientHost(host: ClientHost): () => void {
  if (installedHost) {
    throw new Error('Client host has already been installed');
  }

  installedHost = host;
  return () => {
    if (installedHost === host) installedHost = null;
  };
}

export function getClientHost(): ClientHost {
  if (!installedHost) {
    throw new Error('Client host has not been installed');
  }
  return installedHost;
}

export function getOptionalClientHost(): ClientHost | null {
  return installedHost;
}

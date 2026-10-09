import { join } from 'node:path';
import type { StaticServerOptions } from '@wdio/static-server-service';
import {
  requireWebAppArtifact,
  webAppBuildOutputPath,
} from '../harness/core/runtime/target.ts';
import { isPortFree } from '../services/authStack/stack.ts';
import { specEntriesUseTeams } from './suites.ts';
import { historyNavigationFallback, resolveWebE2EServer } from './webServer.ts';

type Entries = readonly (string | readonly string[])[];

/** Paired product browser for portable native URLs, owned by WDIO's static-server lifecycle. */
export function teamsBrowserServices(
  specs: Entries,
): NonNullable<WebdriverIO.Config['services']> {
  if (!specEntriesUseTeams(specs)) return [];
  const options = {
    folders: [{ mount: '/', path: webAppBuildOutputPath() }],
    middleware: [
      {
        mount: '/',
        middleware: historyNavigationFallback(
          join(webAppBuildOutputPath(), 'index.html'),
        ) as unknown as string,
      },
    ],
    port: resolveWebE2EServer().port,
  } satisfies StaticServerOptions;
  return [['static-server', options]];
}

export async function assertTeamsBrowserServer(
  specs: Entries,
  dependencies = {
    requireArtifact: requireWebAppArtifact,
    portFree: isPortFree,
  },
): Promise<void> {
  if (!specEntriesUseTeams(specs)) return;
  dependencies.requireArtifact();
  const { port } = resolveWebE2EServer();
  if (!(await dependencies.portFree(port)))
    throw new Error(
      `Teams paired browser port ${port} is already occupied; choose CRYSTAL_E2E_WEB_PORT for this isolated run`,
    );
}

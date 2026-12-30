import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { WorkspaceQuery } from '@repo/workspace';
import type { Route } from '@/navigation/routes';
import {
  collectionQuery,
  currentTeamQuery,
  projectsQuery,
  teamsQuery,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import {
  workspacePreviewQuery,
  type WorkspacePreviewRuntime,
} from '@/features/workspace-preview';
import { useAppThemeStore } from '@/shared/stores/theme';
import {
  allRecentQueries,
  openedMostRecentFirst,
} from '../../shared/useAllRecentWorkspaces';
import { DASHBOARD_ROW_SIZE } from '../components/DashboardRow';

/**
 * The longest Home waits for its lists, and then for its pictures. Both come from storage: a whole
 * row of pictures takes about 40 ms to read and decode, so what is still out by then is slow or
 * stuck, and an open Home is worth more than a whole one.
 */
const WAIT_MS = 300;

/**
 * Reads what Home shows before Home is on screen, so it appears once and whole instead of filling
 * in name by name and picture by picture. Only for a library on this device: a hosted catalog
 * answers over the network, and its Home shows what is loading.
 */
export function useHomePreparation() {
  const client = useQueryClient();
  return {
    lists: (context: WorkspaceCatalogContextValue, route: Route | undefined) =>
      settledWithin(WAIT_MS, prepareLists(client, context, route)),
    pictures: (
      runtime: WorkspacePreviewRuntime,
      context: WorkspaceCatalogContextValue,
    ) => preparePictures(client, context, runtime),
  };
}

/**
 * A list that cannot be read is left to its own place on Home, which offers to try again. A late
 * one goes on being read, and its place on Home joins that read.
 */
async function prepareLists(
  client: QueryClient,
  context: WorkspaceCatalogContextValue,
  route: Route | undefined,
): Promise<void> {
  if (context.origin?.kind !== 'local' || route?.screen !== 'dashboard') return;
  const teams = teamsQuery(context);
  const current = currentTeamQuery(context);
  await Promise.all([
    client.prefetchQuery(teams),
    client.prefetchQuery(current),
  ]);
  const teamList = client.getQueryData(teams.queryKey);
  // The team whose projects the sidebar lists, as `useDefaultTeam` picks it.
  const team = client.getQueryData(current.queryKey) ?? teamList?.[0];
  const collections: WorkspaceQuery[] = [
    ...allRecentQueries(context.identity, teamList),
    { kind: 'drafts', userId: context.identity.userId },
  ];
  await Promise.all([
    team && client.prefetchQuery(projectsQuery(context, team.id)),
    ...collections.map((query) =>
      client.prefetchQuery(collectionQuery(context, query)),
    ),
  ]);
}

/**
 * Reads and decodes the pictures of Home's one row of files, so its cards appear with them. The
 * files are those `prepareLists` read: a start on any other screen has none. A picture that is
 * missing, stale or late is asked for by its card, as always.
 */
async function preparePictures(
  client: QueryClient,
  context: WorkspaceCatalogContextValue,
  runtime: WorkspacePreviewRuntime,
): Promise<void> {
  if (context.origin?.kind !== 'local') return;
  const teams = client.getQueryData(teamsQuery(context).queryKey);
  const recent = openedMostRecentFirst(
    allRecentQueries(context.identity, teams).map((query) =>
      client.getQueryData(collectionQuery(context, query).queryKey),
    ),
  );
  const { theme } = useAppThemeStore.getState();
  const row = recent
    .slice(0, DASHBOARD_ROW_SIZE)
    .map(({ id }) => workspacePreviewQuery(runtime, id, theme));
  await settledWithin(
    WAIT_MS,
    Promise.all(
      row.map(async (picture) => {
        await client.prefetchQuery(picture);
        const src = client.getQueryData(picture.queryKey)?.src;
        if (src) await decode(src);
      }),
    ),
  );
  // A card joins a read that is still running, so it would be stuck with it, and would not ask for
  // a picture that turns out to be missing. Ended here, the card starts its own.
  await Promise.all(
    row.map(({ queryKey }) => client.cancelQueries({ queryKey, exact: true })),
  );
}

async function settledWithin(
  limitMs: number,
  work: Promise<unknown>,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, limitMs);
  });
  try {
    await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

async function decode(src: string): Promise<void> {
  const image = new Image();
  image.src = src;
  try {
    await image.decode();
  } catch {
    // The card shows its empty surface for a picture that cannot be decoded.
  }
}

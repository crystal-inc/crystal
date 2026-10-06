import {
  applyWorkspaceCatalogUpdate,
  type CatalogTeamAlias,
} from '../hostedCatalog';
import * as Y from 'yjs';

export const REMOTE_SYNC_ORIGIN = Symbol('workspace-catalog-remote-sync');

const catalogTabId = globalThis.crypto.randomUUID();

interface CatalogSync {
  destroy(): void;
}

export function createCatalogSync(
  dbName: string,
  ydoc: Y.Doc,
  aliases: readonly CatalogTeamAlias[] = [],
): CatalogSync {
  let destroyed = false;

  const receive = (update: Uint8Array) => {
    if (!destroyed)
      applyWorkspaceCatalogUpdate(ydoc, update, aliases, REMOTE_SYNC_ORIGIN);
  };

  let channel: BroadcastChannel | undefined;
  try {
    channel =
      typeof BroadcastChannel === 'undefined'
        ? undefined
        : new BroadcastChannel(`workspace-catalog:${dbName}`);
  } catch {
    channel = undefined;
  }
  if (channel) {
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const message = event.data as
        | { tabId?: unknown; update?: unknown }
        | undefined;
      if (
        message?.tabId !== catalogTabId &&
        message?.update instanceof Uint8Array
      ) {
        receive(message.update);
      }
    };
  }

  const publish = (update: Uint8Array, origin: unknown) => {
    if (destroyed || origin === REMOTE_SYNC_ORIGIN) return;
    channel?.postMessage({ tabId: catalogTabId, update });
  };
  ydoc.on('update', publish);

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ydoc.off('update', publish);
      channel?.close();
    },
  };
}

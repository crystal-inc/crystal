import type { ComponentType, LazyExoticComponent } from 'react';
import type { WorkspaceCatalog } from '@repo/workspace';
import type { DocumentSyncFactory } from './features/editor/core/workspace/documentSync/DocumentSyncProvider';
import type {
  WorkspacePreviewRenderer,
  WorkspacePreviewSource,
} from './features/workspace-preview/generation/types';
import type { ConversationService } from './features/conversations/service';
import type {
  ProductMutationOptions,
  ProductQueryOptions,
} from './shared/types/productDataOptions';
import type { DesignRunProductRuntimeV2 } from './features/design-agent/composition/DesignRunWorkspaceProvider';
import type { BrowserAuthSession } from './features/auth/authSession';

export type { ConversationService } from './features/conversations/service';
export type {
  ProductMutationOptions,
  ProductQueryOptions,
} from './shared/types/productDataOptions';

export type ProductScreen<Props> =
  | ComponentType<Props>
  | LazyExoticComponent<ComponentType<Props>>;

export interface EditorScreenProps {
  workspaceId: string;
  conversationId?: string;
}

export interface ProductScreens {
  editor?: ProductScreen<EditorScreenProps>;
}

export interface WorkspaceCatalogService {
  createWorkspaceCatalog(): Promise<WorkspaceCatalog>;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

export interface WorkspacePreviewService {
  /**
   * `null` when this host cannot bake previews. Reading and displaying an
   * already-generated preview stays available either way.
   */
  createRenderer(): WorkspacePreviewRenderer | null;
  createSource(): WorkspacePreviewSource;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

export interface ProductAuthService {
  readonly session: BrowserAuthSession;
  /** Exact configured provider start URL; absent fails closed in the sign-in surface. */
  readonly signInHref?: string;
}

export interface ProductServices {
  /**
   * The authenticated product stack: a browser session the whole product is
   * gated on, and the realtime document it opens the editor over. Absent on a
   * host that runs the local, unauthenticated composition — the editor then
   * opens its documents locally exactly as before.
   */
  auth?: ProductAuthService;
  /** Application-lifetime authenticated sync, independent of editor navigation. */
  createDocumentSync?: DocumentSyncFactory;
  workspaceCatalog: WorkspaceCatalogService;
  workspacePreview: WorkspacePreviewService;
  conversations: ConversationService;
  /**
   * Present only after authenticated v2 composition has supplied every frozen
   * client dependency. Absence is fail-closed: design generation is
   * unavailable, and nothing substitutes a local design runtime for it.
   */
  designAgent?: DesignRunProductRuntimeV2;
}

/**
 * Endpoint-owned product substitutions.
 *
 * Shared behavior stays in the product package. An app only fills a slot when
 * that screen needs an endpoint-specific implementation or dependencies.
 */
export interface ProductComposition {
  screens: ProductScreens;
  services: ProductServices;
}

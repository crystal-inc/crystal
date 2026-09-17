import type { ComponentType, LazyExoticComponent } from 'react';
import type {
  WorkspaceCatalog,
  WorkspaceDocumentSnapshot,
} from '@repo/workspace';
import type {
  WorkspacePreviewRenderer,
  WorkspacePreviewSource,
} from './features/workspace-preview/generation/types';
import type { DesignRunProductRuntimeV2 } from './features/design-agent/DesignRunWorkspaceProvider';
import type { BrowserAuthSession } from './features/auth/authSession';

export type ProductScreen<Props> =
  | ComponentType<Props>
  | LazyExoticComponent<ComponentType<Props>>;

export interface EditorScreenProps {
  workspaceId: string;
}

export interface ProductScreens {
  editor?: ProductScreen<EditorScreenProps>;
}

/** Data-layer policy a host injects; identical for every product service. */
export interface ProductQueryOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  staleTime: number;
  refetchOnWindowFocus: boolean;
  retry: boolean | number;
}

export interface ProductMutationOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  retry: boolean | number;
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
  auth: ProductAuthService;
  /** Optional host capability that connects a hydrated local draft before realtime joins. */
  connectLocalDocument?: (snapshot: WorkspaceDocumentSnapshot) => Promise<void>;
  workspaceCatalog: WorkspaceCatalogService;
  workspacePreview: WorkspacePreviewService;
  /**
   * Present only after authenticated v2 composition has supplied every frozen
   * client dependency. Absence is fail-closed; no local design runtime is used.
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

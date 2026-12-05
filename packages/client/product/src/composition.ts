import type { ProductQueryClient } from './shared/api/queryClient';
import type { ProductRuntimeContext } from './features/product-access/ProductAccessProvider';
import type { ProductAccessApi } from './features/product-access/productAccessApi';
import type { WorkspaceDocumentService } from './features/workspace-runtime/types';
import { type HostedCatalogRuntime } from './features/workspace-catalog';
import { type ComponentType, type LazyExoticComponent } from 'react';
import { type WorkspaceCatalog } from '@repo/workspace';
import { type DocumentSyncFactory } from './features/editor/core/workspace/documentSync/DocumentSyncProvider';
import {
  type WorkspacePreviewRenderer,
  type WorkspacePreviewSource,
} from './features/workspace-preview/generation/types';
import {
  type ProductMutationOptions,
  type ProductQueryOptions,
} from './shared/types/productDataOptions';
import { type BrowserAuthSession } from './features/auth/authSession';
import { type PasswordAuthApi } from './features/auth/api/passwordAuthApi';
import { type AiExecutionService } from './features/ai-agent/aiExecutionService';
import { type AgentSessionService } from './features/agent/application/agentSessionService';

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
  createWorkspaceCatalog(
    signal?: AbortSignal,
    selection?: import('./navigation/workspaceRoutes').CatalogSelection,
  ): Promise<WorkspaceCatalog>;
  getHostedRuntime?(
    catalog: WorkspaceCatalog,
  ): HostedCatalogRuntime | undefined;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

export interface WorkspacePreviewService {
  /**
   * `null` when this host cannot bake previews. Reading and displaying an
   * already-generated preview stays available either way.
   */
  createRenderer(): WorkspacePreviewRenderer | null;
  createSource(documents: WorkspaceDocumentService): WorkspacePreviewSource;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

export interface ProductAuthService {
  readonly access?: ProductAccessApi;
  readonly session: BrowserAuthSession;
  /**
   * The password endpoints, supplied beside the session so the two always speak to the same
   * server: a sign-in sent to one origin and a session read from another would leave nobody
   * signed in.
   */
  readonly api: PasswordAuthApi;
}

export interface ProductServices {
  documents?: WorkspaceDocumentService;
  /** Application-lifetime authenticated sync, independent of editor navigation. */
  createDocumentSync?: DocumentSyncFactory;
  workspaceCatalog: WorkspaceCatalogService;
  workspacePreview: WorkspacePreviewService;
  aiExecution?: AiExecutionService;
  /** The unified agent's sessions and their live event streams. */
  agent?: AgentSessionService;
  /** Hosts may report missing override images after saving a recovery copy. */
  exportRecovery?(): Promise<void | readonly string[]>;
  dispose?(): Promise<void>;
}

/**
 * Endpoint-owned product substitutions.
 *
 * Shared behavior stays in the product package. An app only fills a slot when
 * that screen needs an endpoint-specific implementation or dependencies.
 */
export interface ProductComposition {
  screens: ProductScreens;
  auth: ProductAuthService;
  createServices(
    context: ProductRuntimeContext,
    queryClient: ProductQueryClient,
  ): ProductServices;
}

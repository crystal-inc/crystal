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
import type { PasswordAuthApi } from './features/auth/api/passwordAuthApi';
import type { AiExecutionService } from './features/ai-agent/aiExecutionService';
import type { AgentSessionService } from './features/agent/application/agentSessionService';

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
  /**
   * The password endpoints, supplied beside the session so the two always speak to the same
   * server: a sign-in sent to one origin and a session read from another would leave nobody
   * signed in.
   */
  readonly api: PasswordAuthApi;
}

export interface ProductServices {
  /**
   * The browser session the whole product is gated on, and the realtime document the editor
   * opens over. Every composition supplies it: there is no unauthenticated product.
   */
  auth: ProductAuthService;
  /** Application-lifetime authenticated sync, independent of editor navigation. */
  createDocumentSync?: DocumentSyncFactory;
  workspaceCatalog: WorkspaceCatalogService;
  workspacePreview: WorkspacePreviewService;
  conversations: ConversationService;
  aiExecution?: AiExecutionService;
  /** The unified agent's sessions and their live event streams. */
  agent: AgentSessionService;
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

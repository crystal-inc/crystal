import { useSyncExternalStore } from 'react';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import {
  hasProductCapability,
  type ProductCapability,
} from '@repo/api-contracts';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getClientHost } from '@/platform';
import {
  useOptionalProductRuntimeContext,
  useProductRuntimeContext,
} from './ProductAccessProvider';
export function useProductAccess() {
  const context = useProductRuntimeContext();
  if (context.kind !== 'online')
    throw new Error('An offline library is not a server access grant');
  return context.access;
}
export function useProductCapability(capability: ProductCapability): boolean {
  const context = useOptionalProductRuntimeContext();
  const document = useOptionalWorkspaceDocumentBinding();
  if (
    document?.ref.origin.kind === 'local' &&
    ['crystal-ai', 'collaboration', 'server-capture'].includes(capability)
  )
    return false;
  return (
    context?.kind === 'online' &&
    hasProductCapability(context.access, capability)
  );
}
/** The open document is local and this device runs the design agent (macOS helper). */
export function useLocalAgentAvailable(): boolean {
  const document = useOptionalWorkspaceDocumentBinding();
  return document?.ref.origin.kind === 'local' && !!getClientHost().localAgent;
}

/**
 * The AI agent panel is offered here: Crystal AI for hosted work, or the device's own
 * agent for a local document. Canvas autocomplete stays `crystal-ai` only.
 */
export function useAgentPanelAvailable(): boolean {
  const crystalAi = useProductCapability('crystal-ai');
  const localAgent = useLocalAgentAvailable();
  return crystalAi || localAgent;
}

/**
 * A design agent can run here, whatever document is open: Crystal AI, or this device's
 * own agent (macOS helper). Gates surfaces with no document, such as Settings › Agents.
 */
export function useDeviceAgentAvailable(): boolean {
  const crystalAi = useProductCapability('crystal-ai');
  return crystalAi || !!getClientHost().localAgent;
}

/** MCP follows proven document ownership and the authenticated device authority. */
export function useMcpToolsAvailable(): boolean {
  const runtime = useOptionalProductRuntimeContext();
  const document = useOptionalWorkspaceDocumentBinding();
  const auth = useOptionalAuthServices();
  const snapshot = useSyncExternalStore(
    auth?.session.subscribe ?? (() => () => {}),
    auth?.session.getSnapshot ?? (() => null),
    auth?.session.getSnapshot ?? (() => null),
  );
  if (!runtime || !document || snapshot?.status !== 'authenticated')
    return false;
  const accountId =
    runtime.kind === 'online' ? runtime.access.userId : runtime.accountId;
  const { origin } = document.ref;
  if (origin.accountId !== accountId || accountId !== snapshot.principal.userId)
    return false;
  if (origin.kind === 'local') {
    if (
      runtime.kind === 'local-library' &&
      runtime.libraryId !== origin.libraryId
    )
      return false;
    const host = getClientHost();
    return !!host.localAgent && !!host.mcp?.authorizeLocalHost;
  }
  return (
    origin.kind === 'hosted' &&
    origin.sessionId === snapshot.principal.sessionId &&
    runtime.kind === 'online' &&
    hasProductCapability(runtime.access, 'crystal-ai')
  );
}

export class ProductCapabilityUnavailableError extends Error {
  readonly code = 'PRODUCT_ACCESS_REQUIRED';
  constructor() {
    super('This feature requires full access.');
    this.name = 'ProductCapabilityUnavailableError';
  }
}

import type { PropertySourceResult } from '@repo/engine/tokens';
import type { ConsumerAddress } from '../../indexes/ValueSourceIndex';
import type { ValueSourceWorkspace } from '../../design-document/WorkspaceSceneView';
import { createWorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import {
  consumersForChangedPaths,
  propagateConsumerValueSources,
  propagateAllValueSources,
  consumersForChangedContext,
  type ValueSourceResolutionSnapshot,
} from './propagateValueSources';

export type ValueSourceInvalidation =
  | { readonly kind: 'paths'; readonly paths: Set<string>; readonly consumers?: readonly ConsumerAddress[] }
  | { readonly kind: 'context'; readonly before: ValueSourceResolutionSnapshot; readonly consumers?: readonly ConsumerAddress[] }
  | { readonly kind: 'environment' }
  | { readonly kind: 'consumers'; readonly consumers: readonly ConsumerAddress[] };

/** Settle an external document write inside its existing atomic transaction. */
export function reconcileValueSources(
  doc: ValueSourceWorkspace,
  invalidation: ValueSourceInvalidation,
): readonly PropertySourceResult[] {
  const mutation = createWorkspaceMutationContext(doc);
  try {
    switch (invalidation.kind) {
      case 'consumers':
        return propagateConsumerValueSources(doc, mutation.context, invalidation.consumers);
      case 'paths':
        return propagateConsumerValueSources(doc, mutation.context, [
          ...consumersForChangedPaths(doc, invalidation.paths),
          ...(invalidation.consumers ?? []),
        ]);
      case 'context':
        return propagateConsumerValueSources(doc, mutation.context, [
          ...consumersForChangedContext(doc, invalidation.before),
          ...(invalidation.consumers ?? []),
        ]);
      case 'environment':
        return propagateAllValueSources(doc, mutation.context);
    }
  } finally {
    mutation.close();
  }
}

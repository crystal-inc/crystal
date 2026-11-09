import type { PropertySourceResult } from '@repo/engine/tokens';
import type { ConsumerAddress } from '../../indexes/ValueSourceIndex';
import type { WorkspaceDoc } from '../../design-document/WorkspaceDoc';
import { createWorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import {
  propagateValueSources,
  propagateConsumerValueSources,
  propagateAllValueSources,
  propagateChangedValueSources,
  type ValueSourceResolutionSnapshot,
} from './propagateValueSources';

export type ValueSourceInvalidation =
  | { readonly kind: 'paths'; readonly paths: Set<string> }
  | { readonly kind: 'context'; readonly before: ValueSourceResolutionSnapshot }
  | { readonly kind: 'environment' }
  | { readonly kind: 'consumers'; readonly consumers: readonly ConsumerAddress[] };

/** Settle an external document write inside its existing atomic transaction. */
export function reconcileValueSources(
  doc: WorkspaceDoc,
  invalidation: ValueSourceInvalidation,
): readonly PropertySourceResult[] {
  const mutation = createWorkspaceMutationContext(doc);
  try {
    switch (invalidation.kind) {
      case 'consumers':
        return propagateConsumerValueSources(doc, mutation.context, invalidation.consumers);
      case 'paths':
        return propagateValueSources(doc, mutation.context, invalidation.paths);
      case 'context':
        return propagateChangedValueSources(doc, mutation.context, invalidation.before);
      case 'environment':
        return propagateAllValueSources(doc, mutation.context);
    }
  } finally {
    mutation.close();
  }
}

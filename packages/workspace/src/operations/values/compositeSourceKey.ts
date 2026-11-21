import type { CompositePropertySourceTarget } from '@repo/engine/tokens';
import type { ConsumerAddress } from '../../indexes/ValueSourceIndex';

/** A single authored composite expands into several indexed subfield bindings. */
export function compositeSourceKey(
  address: ConsumerAddress,
  source: string,
  target: CompositePropertySourceTarget,
): string {
  return JSON.stringify([address.pageId, address.sceneTarget, source, target]);
}

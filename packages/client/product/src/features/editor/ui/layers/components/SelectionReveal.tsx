import { useMountEffect } from '@repo/shared/react';
import type { SelectionRevealRequest } from '../hooks/useRevealSelection';

/** Mounted once per settled intent, after disclosure commits the new rows. */
export function SelectionReveal({
  index,
  request,
  scrollToIndex,
}: {
  readonly index: number;
  readonly request: SelectionRevealRequest;
  readonly scrollToIndex: (index: number) => void;
}) {
  useMountEffect(() => {
    if (request.consume()) scrollToIndex(index);
  });
  return null;
}

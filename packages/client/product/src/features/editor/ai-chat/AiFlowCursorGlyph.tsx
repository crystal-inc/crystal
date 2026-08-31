import type { ComponentProps } from 'react';
import { Cursor } from '@repo/ui-kit/icons';

type Props = ComponentProps<typeof Cursor>;

export function AiFlowCursorGlyph({ className, ...props }: Props) {
  return (
    <Cursor
      {...props}
      aria-hidden='true'
      className={className}
      fill='currentColor'
    />
  );
}

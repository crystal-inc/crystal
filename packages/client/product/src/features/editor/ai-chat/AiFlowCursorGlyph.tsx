import type { ComponentProps } from 'react';
import { Cursor } from '@repo/ui-kit/icons';

type Props = ComponentProps<typeof Cursor> & { readonly color: string };

export function AiFlowCursorGlyph({ color, className, style, ...props }: Props) {
  return (
    <Cursor
      {...props}
      aria-hidden='true'
      strokeWidth={1.35}
      className={`[&>path]:fill-current [&>path]:stroke-white ${className ?? ''}`}
      style={{ ...style, color }}
    />
  );
}

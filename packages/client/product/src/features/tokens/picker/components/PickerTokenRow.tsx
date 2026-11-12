import type { Token, TokenResolutionContextInput } from '@repo/engine/tokens';
import { cn } from '@repo/ui-kit/utils/cn';
import { Tooltip } from '@repo/ui-kit/overlays';
import { PillLeading, PillTrailing } from '../../panel/list/PillPreviewParts';
import { useTokenPreview } from '../../panel/list/useTokenPreview';
import type { PickedToken } from './TokenPickerBody';

interface PickerTokenRowProps {
  readonly context?: TokenResolutionContextInput;
  readonly path: string;
  readonly token: Token;
  readonly current: boolean;
  readonly onPick: (token: PickedToken) => void;
}

/** One pickable Token: its preview, its full path, and its value. */
export function PickerTokenRow({
  path,
  token,
  current,
  onPick,
  context,
}: PickerTokenRowProps) {
  const preview = useTokenPreview(token, context);
  return (
    <Tooltip text={path}>
      <button
        type='button'
        aria-label={path}
        aria-current={current ? 'true' : undefined}
        onClick={() => onPick({ name: path, type: token.type })}
        className={cn(
          'flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-label text-foreground outline-none hover:bg-[var(--panel-input-bg)] focus-visible:bg-[var(--panel-input-bg)]',
          current && 'bg-[var(--panel-input-bg)] font-medium',
        )}
      >
        <PillLeading preview={preview} />
        <span className='min-w-0 flex-1 truncate'>{path}</span>
        <PillTrailing preview={preview} applied={false} />
      </button>
    </Tooltip>
  );
}

import type { Token, TokenResolutionContextInput } from '@repo/engine/tokens';
import { MenuRow, Tooltip } from '@repo/ui-kit/overlays';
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
      <MenuRow
        aria-label={path}
        aria-current={current ? 'true' : undefined}
        onClick={() => onPick({ name: path, type: token.type })}
        className={
          current ? 'bg-[var(--editor-list-control)] font-medium' : undefined
        }
      >
        <PillLeading preview={preview} />
        <span className='min-w-0 flex-1 truncate'>{path}</span>
        <PillTrailing preview={preview} applied={false} />
      </MenuRow>
    </Tooltip>
  );
}

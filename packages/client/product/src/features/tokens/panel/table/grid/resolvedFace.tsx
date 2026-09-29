import {
  resolveTokenValue,
  type Token,
  type TokenResolutionContext,
} from '@repo/engine/tokens';
import { cn } from '@repo/ui-kit/utils/cn';
import { pillPreview } from '../../domain/pillPreview';
import {
  resolvedCellText,
  type ResolvedCellText,
} from '../../domain/resolvedText';

export interface ResolvedFace extends ResolvedCellText {
  /** CSS colour of a colour Token's swatch, else `null`. */
  readonly swatch: string | null;
}

export function resolvedFace(
  token: Pick<Token, 'type' | 'value'>,
  context: TokenResolutionContext,
): ResolvedFace {
  const result = resolveTokenValue(token.value, token.type, context);
  const preview = pillPreview(token.type, result);
  return {
    ...resolvedCellText(result),
    swatch: preview.kind === 'swatch' ? preview.color : null,
  };
}

/**
 * Swatch + resolved text; unresolved reads in the danger family. `muted` reads
 * the text quietly — a value restated from elsewhere ("= Light").
 */
export function ResolvedFaceView({
  face,
  muted = false,
}: {
  readonly face: ResolvedFace;
  readonly muted?: boolean;
}) {
  return (
    <span
      className={cn(
        'flex min-w-0 items-center gap-1.5 px-1',
        face.unresolved
          ? 'text-danger'
          : muted
            ? 'text-app-label-muted'
            : 'text-foreground',
      )}
    >
      {face.swatch ? (
        <span
          aria-hidden='true'
          className='size-2.5 shrink-0 rounded-[3px] border-[0.5px] border-[var(--panel-separator)]'
          style={{ background: face.swatch }}
        />
      ) : null}
      <span className='truncate'>{face.text}</span>
    </span>
  );
}

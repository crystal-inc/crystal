import { isRGBA, rgbaToCss } from '@repo/paint';
import type { TokenValue, ResolvedValue, TokenType } from '@repo/engine/tokens';
import { EditorPreviewStage } from '@/shared/app-shell/sidebar/EditorPreview';
import { useTokenResolution } from '../hooks/useTokenResolution';
import { formatResolvedValue } from '../domain/resolvedText';

export function TokenValuePreview({
  value,
  type,
}: {
  value: TokenValue;
  type: TokenType;
}) {
  const result = useTokenResolution(value, type);
  return (
    <EditorPreviewStage>
      {result.kind === 'Resolved' ? (
        <Sample value={result.value} type={type} />
      ) : (
        <span className='text-danger'>Unresolved</span>
      )}
    </EditorPreviewStage>
  );
}

const SHAPE = 'h-16 w-24 rounded-[8px]';
function Sample({ value, type }: { value: ResolvedValue; type: TokenType }) {
  if (isRGBA(value)) {
    return (
      <span
        className='size-20 rounded-[12px] [box-shadow:var(--app-split-pane-shadow)]'
        style={{ backgroundColor: rgbaToCss(value) }}
      />
    );
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    if ('fontSize' in value) {
      return (
        <span
          className='text-[var(--editor-list-emphasis)]'
          style={{
            fontFamily: [value.fontFamily].flat().join(', '),
            fontSize: Math.min(value.fontSize, 96),
            fontWeight: value.fontWeight,
            letterSpacing: value.letterSpacing,
          }}
        >
          Aa
        </span>
      );
    }
    if ('width' in value) {
      return (
        <span
          className={SHAPE}
          style={{
            border: `${value.width}px ${value.style} ${rgbaToCss(value.color)}`,
          }}
        />
      );
    }
    if ('color' in value) {
      return (
        <span
          className={SHAPE + ' bg-app-surface'}
          style={{
            boxShadow: `${value.type === 'innerShadow' ? 'inset ' : ''}${value.x}px ${value.y}px ${value.radius}px ${value.spread}px ${rgbaToCss(value.color)}`,
          }}
        />
      );
    }
    return (
      <span
        className={SHAPE + ' bg-[var(--editor-list-emphasis)]'}
        style={{ filter: `blur(${value.radius}px)` }}
      />
    );
  }
  if (typeof value === 'number') {
    if (type === 'borderRadius')
      return (
        <span
          className='size-20 bg-[var(--editor-list-emphasis)]'
          style={{ borderRadius: Math.max(0, value) }}
        />
      );
    if (type === 'spacing')
      return (
        <span
          className='flex max-w-full items-center'
          style={{ gap: Math.min(200, Math.max(0, value)) }}
        >
          <span className='h-12 w-6 rounded-[6px] bg-[var(--editor-list-emphasis)]' />
          <span className='h-12 w-6 rounded-[6px] bg-[var(--editor-list-emphasis)]' />
        </span>
      );
    if (type === 'fontSize' || type === 'fontWeight')
      return (
        <span
          className='text-[var(--editor-list-emphasis)]'
          style={{
            fontSize: type === 'fontSize' ? Math.min(96, value) : 36,
            fontWeight: type === 'fontWeight' ? value : undefined,
          }}
        >
          Aa
        </span>
      );
  }
  return (
    <span
      className='max-w-full truncate text-[24px] leading-normal font-medium text-[var(--editor-list-emphasis)]'
      style={{
        fontFamily:
          type === 'fontFamily' ? formatResolvedValue(value) : undefined,
      }}
    >
      {formatResolvedValue(value)}
    </span>
  );
}

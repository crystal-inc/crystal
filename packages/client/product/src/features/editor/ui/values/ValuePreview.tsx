import { rgbaToCss, rgbaToHex, cssToRgba } from '@repo/paint';
import {
  type TokenValue,
  type Token,
  asPureReference,
  containsReference,
  hasParts,
  hasSource,
} from '@repo/engine/tokens';
import {
  useResolvedColor,
  useResolvedValue,
} from '@/features/editor/core/values/hooks';
import { EFFECT_PRESENTATION, isEffectType } from './effect/effectPresentation';

interface ValuePreviewProps {
  token: Token;
}

function isReference(value: TokenValue): string | null {
  if (!hasSource(value) || !value.source) return null;
  return asPureReference(value.source);
}

function isExpression(value: TokenValue): boolean {
  if (!hasSource(value) || !value.source) return false;
  return (
    containsReference(value.source) && asPureReference(value.source) === null
  );
}

/** Compact value preview for a token — color swatch, number, ref arrow, etc. */
export function ValuePreview({ token }: ValuePreviewProps) {
  const { value, type } = token;

  // Composite with source = whole-composite reference
  if (hasSource(value) && value.source) {
    const refPath = isReference(value);
    if (refPath) return <ReferencePreview path={refPath} value={value} />;
    if (isExpression(value))
      return <ExpressionPreview source={value.source} value={value} />;
  }

  // A literal colour carrying its own modifier. The stored source is the BASE,
  // so showing it would be showing a colour this Token never paints — the
  // resolved swatch is the modified one, and the word "modifier" alone (which
  // is all this said before) told the designer a mechanism instead of a value.
  if (type === 'color' && 'modifier' in value && value.modifier) {
    return <ResolvedColorPreview value={value} />;
  }

  // Primitive reference or expression
  if (hasSource(value)) {
    const refPath = isReference(value);
    if (refPath) return <ReferencePreview path={refPath} value={value} />;
    if (isExpression(value)) {
      return <ExpressionPreview source={value.source} value={value} />;
    }
  }

  // Composite with inline parts
  if (hasParts(value)) {
    if (value.type === 'effect') {
      const { type, radius } = value.parts;
      if (isEffectType(type)) {
        const { Icon, label } = EFFECT_PRESENTATION[type];
        return (
          <span className='flex items-center gap-1.5 text-caption text-foreground-muted'>
            <Icon size={12} aria-hidden='true' />
            {label} · {radius}
          </span>
        );
      }
    }
    const parts = value.parts;
    return (
      <span className='text-caption text-[var(--foreground-muted)] truncate max-w-[140px]'>
        {Object.keys(parts).slice(0, 3).join(', ')}
      </span>
    );
  }

  // Literal source value
  if (hasSource(value)) {
    const src = value.source;

    if (type === 'color') {
      const rgba = cssToRgba(src);
      if (rgba) {
        return (
          <span className='flex items-center gap-1.5'>
            <span
              className='w-3 h-3 rounded-sm border border-[var(--panel-separator)] shrink-0'
              style={{ backgroundColor: rgbaToCss(rgba) }}
            />
            <span className='text-caption font-mono text-[var(--foreground-muted)]'>
              {rgbaToHex(rgba)}
            </span>
          </span>
        );
      }
    }

    const num = parseFloat(src);
    if (
      !Number.isNaN(num) &&
      (type === 'dimension' || type === 'number' || type === 'opacity')
    ) {
      return (
        <span className='text-caption font-mono text-[var(--foreground-muted)]'>
          {src}
        </span>
      );
    }

    return (
      <span className='text-caption text-[var(--foreground-muted)] truncate max-w-[140px]'>
        {src}
      </span>
    );
  }

  return null;
}

function ResolvedBadge({
  resolved,
}: {
  resolved: { text: string; error: boolean };
}) {
  return (
    <span
      className={`font-mono shrink-0 flex items-center gap-1 ${resolved.error ? 'text-danger/70' : 'opacity-60'}`}
    >
      {resolved.error && (
        <span className='w-1.5 h-1.5 rounded-full bg-danger shrink-0' />
      )}
      = {resolved.text}
    </span>
  );
}

function ReferencePreview({
  path,
  value,
}: {
  path: string;
  value: TokenValue;
}) {
  const resolved = useResolvedValue(value);
  return (
    <span className='flex items-center gap-1.5 text-caption text-[var(--foreground-muted)] truncate max-w-[180px]'>
      <ResolvedColorDot value={value} />
      <span className='truncate'>→ {path}</span>
      {resolved && <ResolvedBadge resolved={resolved} />}
    </span>
  );
}

function ExpressionPreview({
  source,
  value,
}: {
  source: string;
  value: TokenValue;
}) {
  const resolved = useResolvedValue(value);
  return (
    <span className='flex items-center gap-1.5 text-caption text-[var(--foreground-muted)] truncate max-w-[180px]'>
      <ResolvedColorDot value={value} />
      <span className='font-mono truncate'>{source}</span>
      {resolved && <ResolvedBadge resolved={resolved} />}
    </span>
  );
}

/**
 * The colour a referenced or computed Token produces, beside its source text.
 *
 * A literal colour row has always led with a swatch; a referenced one led with
 * an arrow and left the reader to picture the colour from a hex code. Renders
 * nothing for a Token that is not a colour, and nothing when the colour cannot
 * be resolved — the row's own red "unresolved" badge is already saying so, and
 * a second marker beside it would only be louder, not clearer.
 */
function ResolvedColorDot({ value }: { value: TokenValue }) {
  const color = useResolvedColor(value);
  if (color?.kind !== 'color') return null;
  return (
    <span
      aria-hidden='true'
      className='w-3 h-3 rounded-sm border border-[var(--panel-separator)] shrink-0'
      style={{ backgroundColor: rgbaToCss(color.rgba) }}
    />
  );
}

/** Swatch + resolved hex, for a colour whose stored source is not the answer. */
function ResolvedColorPreview({ value }: { value: TokenValue }) {
  const color = useResolvedColor(value);
  if (color?.kind !== 'color') {
    return (
      <span className='text-caption text-danger/70 truncate max-w-[180px]'>
        unresolved
      </span>
    );
  }
  return (
    <span className='flex items-center gap-1.5'>
      <span
        aria-hidden='true'
        className='w-3 h-3 rounded-sm border border-[var(--panel-separator)] shrink-0'
        style={{ backgroundColor: rgbaToCss(color.rgba) }}
      />
      <span className='text-caption font-mono text-[var(--foreground-muted)]'>
        {rgbaToHex(color.rgba)}
      </span>
    </span>
  );
}

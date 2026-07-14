import { rgbaToCss, rgbaToHex, cssToRgba } from '@repo/paint';
import {
  type AnyVariableValue,
  type Variable,
  asPureReference,
  containsReference,
  hasParts,
  hasSource,
} from '@repo/engine/variables';
import { useResolvedValue } from '@/features/editor/core/values/hooks';

interface ValuePreviewProps {
  variable: Variable;
}

function isReference(value: AnyVariableValue): string | null {
  if (!hasSource(value) || !value.source) return null;
  return asPureReference(value.source);
}

function isExpression(value: AnyVariableValue): boolean {
  if (!hasSource(value) || !value.source) return false;
  return containsReference(value.source) && asPureReference(value.source) === null;
}

/** Compact value preview for a variable — color swatch, number, ref arrow, etc. */
export function ValuePreview({ variable }: ValuePreviewProps) {
  const { value, type } = variable;

  // Composite with source = whole-composite reference
  if (hasSource(value) && value.source) {
    const refPath = isReference(value);
    if (refPath) return <ReferencePreview path={refPath} value={value} />;
    if (isExpression(value)) return <ExpressionPreview source={value.source} value={value} />;
  }

  // Primitive with modifier (color token with modifier)
  if (type === 'color' && 'modifier' in value && value.modifier) {
    return <span className="text-caption text-[var(--foreground-muted)]">modifier</span>;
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
    const parts = (value as { parts: unknown }).parts;
    return (
      <span className="text-caption text-[var(--foreground-muted)] truncate max-w-[140px]">
        {Array.isArray(parts)
          ? `${parts.length} shadow${parts.length === 1 ? '' : 's'}`
          : Object.keys(parts as object).slice(0, 3).join(', ')}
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
          <span className="flex items-center gap-1.5">
            <span
              className="w-3 h-3 rounded-sm border border-[var(--panel-separator)] shrink-0"
              style={{ backgroundColor: rgbaToCss(rgba) }}
            />
            <span className="text-caption font-mono text-[var(--foreground-muted)]">{rgbaToHex(rgba)}</span>
          </span>
        );
      }
    }

    if (type === 'boolean') {
      return (
        <span className="text-caption text-[var(--foreground-muted)]">
          {src === 'true' ? 'true' : 'false'}
        </span>
      );
    }

    const num = parseFloat(src);
    if (!Number.isNaN(num) && (type === 'dimension' || type === 'number' || type === 'opacity')) {
      return <span className="text-caption font-mono text-[var(--foreground-muted)]">{src}</span>;
    }

    return (
      <span className="text-caption text-[var(--foreground-muted)] truncate max-w-[140px]">
        {src}
      </span>
    );
  }

  return null;
}

function ResolvedBadge({ resolved }: { resolved: { text: string; error: boolean } }) {
  return (
    <span className={`font-mono shrink-0 flex items-center gap-1 ${resolved.error ? 'text-red-400/70' : 'opacity-60'}`}>
      {resolved.error && <span className="w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" />}
      = {resolved.text}
    </span>
  );
}

function ReferencePreview({ path, value }: { path: string; value: AnyVariableValue }) {
  const resolved = useResolvedValue(value);
  return (
    <span className="flex items-center gap-1.5 text-caption text-[var(--foreground-muted)] truncate max-w-[180px]">
      <span className="truncate">→ {path}</span>
      {resolved && <ResolvedBadge resolved={resolved} />}
    </span>
  );
}

function ExpressionPreview({ source, value }: { source: string; value: AnyVariableValue }) {
  const resolved = useResolvedValue(value);
  return (
    <span className="flex items-center gap-1.5 text-caption text-[var(--foreground-muted)] truncate max-w-[180px]">
      <span className="font-mono truncate">{source}</span>
      {resolved && <ResolvedBadge resolved={resolved} />}
    </span>
  );
}

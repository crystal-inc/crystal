export interface ResolvedStyle {
  /** Raw fill value — keyword (`none`, `currentColor`), color string, or `url(#id)`. */
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeLinecap: 'butt' | 'round' | 'square';
  strokeLinejoin: 'miter' | 'round' | 'bevel';
  strokeDasharray: string;
  fillRule: 'nonzero' | 'evenodd';
  opacity: number;
  fillOpacity: number;
  strokeOpacity: number;
  currentColor: string;
}

export interface InheritedStyle {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  fillOpacity?: number;
  strokeOpacity?: number;
  currentColor?: string;
}

const DEFAULTS: ResolvedStyle = {
  fill: 'black',
  stroke: 'none',
  strokeWidth: 1,
  strokeLinecap: 'butt',
  strokeLinejoin: 'miter',
  strokeDasharray: 'none',
  fillRule: 'nonzero',
  opacity: 1,
  fillOpacity: 1,
  strokeOpacity: 1,
  currentColor: '#000',
};

function parseInlineStyle(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const pair of raw.split(';')) {
    const [k, v] = pair.split(':').map((s) => s.trim());
    if (k && v) out[k] = v;
  }
  return out;
}

function n(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const parsed = parseFloat(v);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Resolve the style of one SVG element given its presentation attributes,
 * and the inherited style from the parent chain.
 *
 * Precedence (highest wins): inline `style="..."` > presentation attrs > inherited > defaults.
 */
export function resolveStyle(
  attrs: Record<string, string | undefined>,
  inherited: InheritedStyle,
): ResolvedStyle {
  const inline = parseInlineStyle(attrs.style);
  const pick = (key: string, fallback: string): string =>
    inline[key] ?? attrs[key] ?? fallback;

  const currentColor = inherited.currentColor ?? attrs.color ?? DEFAULTS.currentColor;

  return {
    fill: pick('fill', inherited.fill ?? DEFAULTS.fill),
    stroke: pick('stroke', inherited.stroke ?? DEFAULTS.stroke),
    strokeWidth: n(inline['stroke-width'] ?? attrs['stroke-width'], inherited.strokeWidth ?? DEFAULTS.strokeWidth),
    strokeLinecap: (pick('stroke-linecap', DEFAULTS.strokeLinecap) as ResolvedStyle['strokeLinecap']),
    strokeLinejoin: (pick('stroke-linejoin', DEFAULTS.strokeLinejoin) as ResolvedStyle['strokeLinejoin']),
    strokeDasharray: pick('stroke-dasharray', DEFAULTS.strokeDasharray),
    fillRule: (pick('fill-rule', DEFAULTS.fillRule) as ResolvedStyle['fillRule']),
    opacity: n(inline['opacity'] ?? attrs['opacity'], inherited.opacity ?? DEFAULTS.opacity),
    fillOpacity: n(inline['fill-opacity'] ?? attrs['fill-opacity'], inherited.fillOpacity ?? DEFAULTS.fillOpacity),
    strokeOpacity: n(inline['stroke-opacity'] ?? attrs['stroke-opacity'], inherited.strokeOpacity ?? DEFAULTS.strokeOpacity),
    currentColor,
  };
}

/**
 * What stands in the place of a shader Crystal cannot draw: its own colours, so
 * the design keeps its look and the layer keeps its name, size and corners.
 */
export function shaderPlaceholderBackground(
  props: Readonly<Record<string, unknown>>,
): string | null {
  const colors = [
    props.colorBack,
    ...(Array.isArray(props.colors) ? (props.colors as unknown[]) : []),
    ...Object.entries(props)
      .filter(([name]) => /^color[A-Z]/.test(name) && name !== 'colorBack')
      .map(([, value]) => value),
  ].filter(
    (value): value is string =>
      typeof value === 'string' &&
      /^[#a-z][\w#(),.%/\s-]*$/i.test(value) &&
      // Paper's default `colorBack`: the layer's own background shows instead.
      !/^#[\da-f]{6}00$/i.test(value),
  );
  if (colors.length === 0) return null;
  const [only] = colors;
  return `linear-gradient(135deg, ${(colors.length === 1 ? [only, only] : colors).join(', ')})`;
}

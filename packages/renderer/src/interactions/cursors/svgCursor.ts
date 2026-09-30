function doubleSvgIntrinsicSize(svg: string): string {
  const rootEnd = svg.indexOf('>');
  const root = svg.slice(0, rootEnd + 1);
  const width = /\bwidth="([\d.]+)"/.exec(root);
  const height = /\bheight="([\d.]+)"/.exec(root);
  if (rootEnd < 0 || !width || !height) {
    throw new Error('Cursor SVG needs an intrinsic size');
  }
  return (
    root
      .replace(width[0], `width="${Number(width[1]) * 2}"`)
      .replace(height[0], `height="${Number(height[1]) * 2}"`) +
    svg.slice(rootEnd + 1)
  );
}

/** WebKit uses the 2x source at the original logical size on Retina screens. */
export function svgCursorValue(
  svg: string,
  hotspot: Readonly<{ x: number; y: number }>,
  fallback: string,
): string {
  const url = `data:image/svg+xml,${encodeURIComponent(doubleSvgIntrinsicSize(svg))}`;
  return `image-set(url("${url}") 2x) ${hotspot.x} ${hotspot.y}, ${fallback}`;
}

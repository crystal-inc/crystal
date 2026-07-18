/**
 * SVG fixture builders + arbitraries (NON-runnable support module — underscore
 * per `.oneagent/rules/testing-conventions.md`). Each builder emits a
 * fixed-STRUCTURE SVG document for one feature; the parametric bits (sizes,
 * colours, counts) are the arbitraries the round-trip property fuzzes. The
 * fidelity-matrix observation test reuses the same builders with fixed values.
 */

import { fc } from '@fast-check/vitest';

/** A 6-digit `#rrggbb` hex from a 24-bit int (matches the exporter's output). */
export function hex(n: number): string {
  return `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;
}

export const colorArb: fc.Arbitrary<string> = fc.integer({ min: 0, max: 0xffffff }).map(hex);
export const dimArb: fc.Arbitrary<number> = fc.integer({ min: 20, max: 400 });
export const radiusArb: fc.Arbitrary<number> = fc.integer({ min: 1, max: 10 });
export const strokeWidthArb: fc.Arbitrary<number> = fc.integer({ min: 1, max: 8 });

const svg = (w: number, h: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`;

export function solidRectSvg(p: { w: number; h: number; rw: number; rh: number; fill: string }): string {
  return svg(p.w, p.h, `<rect x="5" y="5" width="${p.rw}" height="${p.rh}" fill="${p.fill}"/>`);
}

export function ellipseSvg(p: { w: number; h: number; fill: string }): string {
  const cx = p.w / 2;
  const cy = p.h / 2;
  return svg(p.w, p.h, `<ellipse cx="${cx}" cy="${cy}" rx="${cx - 2}" ry="${cy - 2}" fill="${p.fill}"/>`);
}

export function pathSvg(p: { w: number; h: number; a: number; b: number; fill: string }): string {
  return svg(p.w, p.h, `<path d="M 0 0 L ${p.a} 0 L ${p.a} ${p.b} L 0 ${p.b} Z" fill="${p.fill}"/>`);
}

export function polygonSvg(p: { w: number; h: number; fill: string }): string {
  const points = `${p.w / 2},2 ${p.w - 2},${p.h - 2} 2,${p.h - 2}`;
  return svg(p.w, p.h, `<polygon points="${points}" fill="${p.fill}"/>`);
}

export function groupSvg(p: { w: number; h: number; dx: number; dy: number; rw: number; rh: number; fill: string }): string {
  return svg(
    p.w,
    p.h,
    `<g transform="translate(${p.dx} ${p.dy})"><rect x="0" y="0" width="${p.rw}" height="${p.rh}" fill="${p.fill}"/></g>`,
  );
}

export function roundedRectSvg(p: { w: number; h: number; rw: number; rh: number; r: number; fill: string }): string {
  return svg(p.w, p.h, `<rect x="4" y="4" width="${p.rw}" height="${p.rh}" rx="${p.r}" ry="${p.r}" fill="${p.fill}"/>`);
}

export function uniformStrokeSvg(p: { w: number; h: number; rw: number; rh: number; stroke: string; width: number }): string {
  return svg(
    p.w,
    p.h,
    `<rect x="6" y="6" width="${p.rw}" height="${p.rh}" fill="none" stroke="${p.stroke}" stroke-width="${p.width}"/>`,
  );
}

function stopsMarkup(colors: readonly string[]): string {
  const last = colors.length - 1;
  return colors
    .map((c, i) => `<stop offset="${last === 0 ? 0 : i / last}" stop-color="${c}"/>`)
    .join('');
}

export function linearGradientSvg(p: { w: number; h: number; colors: readonly string[] }): string {
  const defs = `<defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">${stopsMarkup(p.colors)}</linearGradient></defs>`;
  return svg(p.w, p.h, `${defs}<rect x="0" y="0" width="${p.w}" height="${p.h}" fill="url(#lg)"/>`);
}

export function radialGradientSvg(p: { w: number; h: number; colors: readonly string[] }): string {
  const defs = `<defs><radialGradient id="rg" cx="0.5" cy="0.5" r="0.5">${stopsMarkup(p.colors)}</radialGradient></defs>`;
  return svg(p.w, p.h, `${defs}<rect x="0" y="0" width="${p.w}" height="${p.h}" fill="url(#rg)"/>`);
}

export function dropShadowSvg(p: { w: number; h: number; rw: number; rh: number; fill: string; dx: number; dy: number }): string {
  const defs = `<defs><filter id="ds"><feDropShadow dx="${p.dx}" dy="${p.dy}" stdDeviation="2" flood-color="#000000" flood-opacity="0.5"/></filter></defs>`;
  return svg(p.w, p.h, `${defs}<rect x="8" y="8" width="${p.rw}" height="${p.rh}" fill="${p.fill}" filter="url(#ds)"/>`);
}

/** A mixed-run `<text>`: a bold run + a normal run with distinct colours. */
export function mixedTextSvg(p: { w: number; h: number; boldColor: string; normalColor: string }): string {
  const text =
    `<text x="10" y="30" font-size="16" font-family="Inter">` +
    `<tspan font-weight="700" fill="${p.boldColor}">Bold</tspan>` +
    `<tspan fill="${p.normalColor}">Normal</tspan>` +
    `</text>`;
  return svg(p.w, p.h, text);
}

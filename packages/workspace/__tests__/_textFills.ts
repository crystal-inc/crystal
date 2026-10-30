import { cssToRgba, rgbaToHex8, type Fill } from '@repo/paint';

export function textFills(css: string, opacity = 1): Fill[] {
  return [
    {
      referenceId: 'text-fill',
      paint: { type: 'solid', color: cssToRgba(css)! },
      opacity,
      visible: true,
    },
  ];
}

export function textFillColor(
  marks:
    | readonly { type: string; attrs?: Record<string, unknown> }[]
    | undefined,
): string | undefined {
  const fill = (
    marks?.find((mark) => mark.type === 'fills')?.attrs?.value as
      | Fill[]
      | undefined
  )?.[0];
  return fill?.paint.type === 'solid'
    ? rgbaToHex8(fill.paint.color)
    : undefined;
}

export function textFillOpacity(
  marks:
    | readonly { type: string; attrs?: Record<string, unknown> }[]
    | undefined,
): number | undefined {
  return (
    marks?.find((mark) => mark.type === 'fills')?.attrs?.value as
      | Fill[]
      | undefined
  )?.[0]?.opacity;
}

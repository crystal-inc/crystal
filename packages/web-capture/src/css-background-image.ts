type Size = { width: number; height: number };

/** Map the design box's normalized coordinates onto the exact CSS-covered source image region. */
export function coverBackgroundCrop(
  box: Size,
  image: Size,
  x: string,
  y: string,
): [number, number, number, number, number, number] {
  const scale = Math.max(box.width / image.width, box.height / image.height);
  const width = image.width * scale,
    height = image.height * scale;
  const position = (value: string, remaining: number): number => {
    if (value === 'center') return remaining / 2;
    if (value === 'left' || value === 'top') return 0;
    if (value === 'right' || value === 'bottom') return remaining;
    if (/^-?[\d.]+%$/.test(value))
      return (remaining * Number.parseFloat(value)) / 100;
    if (/^-?[\d.]+px$/.test(value)) return Number.parseFloat(value);
    const calc = value.match(/^calc\((-?[\d.]+)%\s*([+-])\s*([\d.]+)px\)$/);
    if (calc)
      return (
        (remaining * Number(calc[1])) / 100 +
        Number(calc[3]) * (calc[2] === '-' ? -1 : 1)
      );
    throw new Error(`Unsupported background position ${value}`);
  };
  const zero = (value: number) => (value === 0 ? 0 : value);
  return [
    box.width / width,
    0,
    zero(-position(x, box.width - width) / width),
    0,
    box.height / height,
    zero(-position(y, box.height - height) / height),
  ];
}

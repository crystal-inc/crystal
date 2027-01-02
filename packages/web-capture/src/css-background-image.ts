type Size = { width: number; height: number };

export interface BackgroundImageSize {
  width: number | null;
  height: number | null;
}

/** CSS pixel sizes, with at most one intrinsic-size axis. */
export function explicitBackgroundImageSize(
  value: string,
  scale: number,
): BackgroundImageSize | null {
  const [x, y = 'auto', extra] = value.trim().split(/\s+/);
  if (extra !== undefined) return null;
  const pixels = (dimension: string | undefined) => {
    if (dimension === 'auto') return null;
    return /^(?:\d+(?:\.\d+)?|\.\d+)px$/.test(dimension ?? '')
      ? Number.parseFloat(dimension!) * scale
      : NaN;
  };
  const width = pixels(x);
  const height = pixels(y);
  if (
    (width === null && height === null) ||
    (width !== null && !(width > 0)) ||
    (height !== null && !(height > 0))
  )
    return null;
  return { width, height };
}

/**
 * The size `background-size` draws an image at: `natural` where the image has one of its own, and
 * as large as it fits for one that has only proportions. Null where CSS says more than lengths,
 * percentages and `auto`, or the image's own size is needed and not known.
 */
export function usedBackgroundImageSize(
  value: string,
  box: Size,
  natural: (Size & { ratioOnly: boolean }) | null,
  scale: number,
): Size | null {
  const [x = '', y = 'auto', extra] = value.trim().split(/\s+/);
  if (extra !== undefined) return null;
  const length = (dimension: string, whole: number) => {
    if (dimension === 'auto') return null;
    const amount = /^(\d+(?:\.\d+)?|\.\d+)(px|%)$/.exec(dimension);
    if (!amount) return NaN;
    return amount[2] === '%'
      ? (whole * Number(amount[1])) / 100
      : Number(amount[1]) * scale;
  };
  const width = length(x, box.width);
  const height = length(y, box.height);
  if (width !== null && height !== null)
    return width > 0 && height > 0 ? { width, height } : null;
  if (!natural) return null;
  if (width === null && height === null) {
    const drawn = natural.ratioOnly
      ? Math.min(box.width / natural.width, box.height / natural.height)
      : scale;
    return { width: natural.width * drawn, height: natural.height * drawn };
  }
  const size =
    width === null
      ? { width: (height! * natural.width) / natural.height, height: height! }
      : { width, height: (width * natural.height) / natural.width };
  return size.width > 0 && size.height > 0 ? size : null;
}

/** A CSS position in an already sized image's remaining space. */
export function backgroundImagePosition(
  value: string,
  remaining: number,
  scale = 1,
): number {
  if (value === 'center') return remaining / 2;
  if (value === 'left' || value === 'top') return 0;
  if (value === 'right' || value === 'bottom') return remaining;
  if (/^-?[\d.]+%$/.test(value))
    return (remaining * Number.parseFloat(value)) / 100;
  if (/^-?[\d.]+px$/.test(value)) return Number.parseFloat(value) * scale;
  return NaN;
}

/** Place a single no-repeat image without using a crop shader that clamps over the empty area. */
export function containedBackgroundImage(
  box: Size,
  size: BackgroundImageSize,
  intrinsic: Size,
  x: string,
  y: string,
  scale: number,
  radius: readonly [number, number, number, number],
): (Size & { x: number; y: number }) | null {
  const width =
    size.width ?? (size.height! * intrinsic.width) / intrinsic.height;
  const height =
    size.height ?? (size.width! * intrinsic.height) / intrinsic.width;
  const left = backgroundImagePosition(x, box.width - width, scale);
  const top = backgroundImagePosition(y, box.height - height, scale);
  const right = box.width - (left + width);
  const bottom = box.height - (top + height);
  if (
    ![width, height, left, top].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    left < 0 ||
    top < 0 ||
    right < 0 ||
    bottom < 0 ||
    // The parent need not clip foreground children. Reuse an image child only
    // when it is wholly clear of the corners that clip the source background.
    (left < radius[0] && top < radius[0]) ||
    (right < radius[1] && top < radius[1]) ||
    (right < radius[2] && bottom < radius[2]) ||
    (left < radius[3] && bottom < radius[3])
  )
    return null;
  return { x: left, y: top, width, height };
}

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
    const simple = backgroundImagePosition(value, remaining);
    if (Number.isFinite(simple)) return simple;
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

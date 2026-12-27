/** `parseSvg` refused a document that draws more layers than its caller's `maxLayers`. */
export class SvgLayerLimitError extends Error {
  constructor(maxLayers: number) {
    super(`SVG draws more than ${maxLayers} layers`);
    this.name = 'SvgLayerLimitError';
  }
}

/**
 * Counts layers while the walk makes them. `<use>` elements that nest multiply:
 * six levels of ten draw a million layers from 2 kB, so a limit checked on the
 * finished tree comes after the time and memory are spent.
 */
export interface LayerBudget {
  /** One layer made. */
  layer(): void;
  /**
   * One `<use>` followed that drew nothing. It makes no layer, but nested ones
   * multiply the walk all the same, so they are held, apart, to the same number.
   */
  emptyUse(): void;
}

export function createLayerBudget(maxLayers = Infinity): LayerBudget {
  let layers = 0;
  let emptyUses = 0;
  return {
    layer() {
      if (++layers > maxLayers) throw new SvgLayerLimitError(maxLayers);
    },
    emptyUse() {
      if (++emptyUses > maxLayers) throw new SvgLayerLimitError(maxLayers);
    },
  };
}

/** `parseSvg` refused a document too large for its caller's `maxLayers`; `message` says how. */
export class SvgLayerLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SvgLayerLimitError';
  }
}

/**
 * Elements a document may hold beside its layers: titles, wrappers, whitespace.
 * Exported artwork has a few per layer, and reading this many takes tens of
 * milliseconds.
 */
const MAX_UNDRAWN_ELEMENTS = 100_000;

/**
 * Counts layers and visited elements while the walk makes them. `<use>` elements
 * multiply what they point at: six nested levels of ten draw a million layers
 * from 2 kB, and three thousand copies of a group of titles visit millions of
 * elements that draw nothing. A limit checked on the finished tree comes after
 * the time and memory are spent.
 */
export interface LayerBudget {
  /** One layer made. */
  layer(): void;
  /** One element visited, each `<use>` copy of it included, whether it draws or not. */
  visit(): void;
}

export function createLayerBudget(maxLayers = Infinity): LayerBudget {
  const maxVisits = maxLayers + MAX_UNDRAWN_ELEMENTS;
  let layers = 0;
  let visits = 0;
  return {
    layer() {
      if (++layers > maxLayers)
        throw new SvgLayerLimitError(
          `the SVG has more than ${maxLayers} layers`,
        );
    },
    visit() {
      if (++visits > maxVisits)
        throw new SvgLayerLimitError(
          `the SVG has more than ${maxVisits} elements, <use> copies included`,
        );
    },
  };
}

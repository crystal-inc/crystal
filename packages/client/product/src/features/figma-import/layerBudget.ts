import { FigImportError } from './FigImportError';

/** Layers an import may bring. Components showing one another multiply, so a few
 *  hundred bytes can ask for billions; the largest page seen in a real file has
 *  half a million. */
export const MAX_LAYERS = 5_000_000;

/** Layers a pass over its instances may visit, each again in every instance around
 *  it; the largest real file comes to under a million. */
export const MAX_VISITS = 10_000_000;

/** Ends the work on a design that asks for more of it than any real one. */
export class LayerBudget {
  #left: number;

  constructor(layers: number) {
    this.#left = layers;
  }

  spend(): void {
    if (this.#left-- <= 0)
      throw new FigImportError(
        'limit-exceeded',
        'The design has too many layers',
      );
  }
}

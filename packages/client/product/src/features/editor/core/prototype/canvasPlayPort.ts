import {
  PlayInteractionHandler,
  type CanvasPlaySession,
  type RenderCoreCanvasEngine,
} from '@repo/renderer';

/** One canvas's play seam: a session owns its primary pointer until released. */
export interface CanvasPlayPort {
  /** Start a session; the returned function ends exactly this one. */
  start(session: CanvasPlaySession): () => void;
}

/** The play port of a mounted engine, or undefined when it has no play handler. */
export function createCanvasPlayPort(
  interactions: RenderCoreCanvasEngine['interactions'],
): CanvasPlayPort | undefined {
  const handler = interactions
    .getPlugins()
    .find(
      (plugin): plugin is PlayInteractionHandler =>
        plugin instanceof PlayInteractionHandler,
    );
  if (!handler) return undefined;
  return {
    start(session) {
      const previousMode = interactions.getMode();
      interactions.setMode('play');
      const end = handler.activate(session);
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        end();
        if (interactions.getMode() === 'play')
          interactions.setMode(previousMode);
      };
    },
  };
}

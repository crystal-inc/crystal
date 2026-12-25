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
      // A drag still held, or a colour being picked, ends here: neither may
      // write to the canvas once it is played.
      const release = interactions.takeOver('play');
      const end = handler.activate(session);
      return () => {
        end();
        release();
      };
    },
  };
}

/**
 * Backward-compat re-export. The implementation moved to `./render/textShape`
 * after the cutover from PIXI.Text to the CanvasKit + atlas + custom-shader
 * mesh pipeline. Downstream code keeps importing from this path so:
 *
 *   import { TextShape } from '@repo/renderer/shapes/text/TextShape';
 *
 * and `apps/web`'s `setupEngine` work unchanged.
 */
export { TextShape } from './render/textShape';

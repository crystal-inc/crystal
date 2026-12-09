import type { LocalScene } from '@repo/engine/scene';

/**
 * Whether this canvas shows something that is not the file: a gesture in
 * flight, or a preview drawn over the committed scene. Geometry the canvas
 * derives privately to draw the file as it is (a `derived-background` owner,
 * kept for content whose layout it could not publish, such as an agent's) is
 * the file and does not count, however long it stays.
 */
export function showsLocalPreview(
  scene: Pick<LocalScene, 'isEmpty'> | null | undefined,
  presence: { getLocalPresence(): unknown },
): boolean {
  return (
    scene?.isEmpty(undefined, { normalOnly: true }) === false ||
    presence.getLocalPresence() !== null
  );
}

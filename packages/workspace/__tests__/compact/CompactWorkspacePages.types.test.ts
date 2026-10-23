import { expectTypeOf, it } from 'vitest';
import type { CompactSceneGraph } from '@repo/engine/compact';
import type { SceneGraph } from '@repo/engine/scene';

/** The public members of a class (private ones make it nominal). */
type PublicSurface<T> = { [K in keyof T]: T[K] };

// `CompactWorkspacePages` hands a page's CompactSceneGraph out as the page's
// `SceneGraph`: that is sound only while it implements every public member.
it('CompactSceneGraph implements the whole public SceneGraph surface', () => {
  expectTypeOf<CompactSceneGraph>().toMatchTypeOf<PublicSurface<SceneGraph>>();
});

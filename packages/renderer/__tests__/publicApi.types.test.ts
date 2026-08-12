import { expectTypeOf, it } from 'vitest';
import type * as Renderer from '../src/index';
import type {
  NodeLiveEditFinalize,
  NodeLiveEditSession,
} from '../src/interactions/NodeLiveEditSession';

it('exposes semantic scene editing without the arbitrary node-patch commit API', () => {
  expectTypeOf<typeof Renderer>().toHaveProperty('SceneLiveEditSession');
  expectTypeOf<typeof Renderer>().not.toHaveProperty('NodeLiveEditSession');
  expectTypeOf<typeof Renderer>().not.toHaveProperty('writeOverridesToGraph');
});

it('requires an explicit domain finalize for the internal node overlay lifecycle', () => {
  expectTypeOf<Parameters<NodeLiveEditSession['commit']>>().toEqualTypeOf<
    [label: string, finalize: NodeLiveEditFinalize]
  >();
});

import { it } from '@fast-check/vitest';
import * as fc from 'fast-check';
import { expect } from 'vitest';
import { durableStorageRig } from '../_durableStorageRig';
import { createVersionedKeyedValueStore } from '../../../src/persistence/KeyedValueStore';
it.prop([fc.jsonValue(), fc.uint8Array({ maxLength: 1024 })])(
  'JSON and bytes retain their type and content after opening another store',
  async (json, bytes) => {
    const rig = durableStorageRig(crypto.randomUUID());
    await rig.values.put('json', json);
    await rig.values.put('bytes', bytes);
    const reopened = createVersionedKeyedValueStore(rig.versionedValues);
    expect(await reopened.get('json')).toEqual(json);
    expect(await reopened.get('bytes')).toEqual(bytes);
  },
);
it.prop([fc.constantFrom(-0, 0, -1, 1, Number.MIN_VALUE, Number.MAX_VALUE)])(
  'finite JSON numbers round-trip exactly',
  async (number) => {
    const rig = durableStorageRig(crypto.randomUUID());
    await rig.values.put('number', number);
    expect(await rig.values.get('number')).toBe(number);
  },
);

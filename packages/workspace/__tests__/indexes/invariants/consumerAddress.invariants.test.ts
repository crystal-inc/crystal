import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { componentLayerId } from '@repo/engine/scene';
import {
  consumerAddressKey,
  type ConsumerAddress,
} from '../../../src/indexes/ValueSourceIndex';
import { PropertySourceDiagnostics } from '../../../src/indexes/PropertySourceDiagnostics';

const requiredErrorCode = fc.constantFrom(
  'missing-reference',
  'cycle',
  'incompatible-type',
  'unsupported-unit',
  'missing-basis',
  'non-finite',
  'out-of-range',
);

const addressArbitrary = fc
  .record({
    pageId: fc.string(),
    instanceId: fc.string(),
    layerPath: fc.array(fc.string({ minLength: 1 }), { maxLength: 5 }),
  })
  .map(
    ({ pageId, instanceId, layerPath }): ConsumerAddress => ({
      pageId,
      sceneTarget:
        layerPath.length === 0
          ? { kind: 'node', nodeId: instanceId }
          : {
              kind: 'instance-layer',
              instanceId,
              layerPath: layerPath.map(componentLayerId),
            },
      bindingTarget: { kind: 'transform', field: 'width' },
    }),
  );

it.prop([addressArbitrary])(
  'keeps page identity collision-safe for every ConsumerAddress string',
  (address) => {
    const other = { ...address, pageId: `${address.pageId}\u0000other` };

    expect(consumerAddressKey(other)).not.toBe(consumerAddressKey(address));
  },
);

it.prop([addressArbitrary, fc.string(), requiredErrorCode])(
  'restores only the same invalid source at the same exact address',
  (address, sourceText, code) => {
    const diagnostics = new PropertySourceDiagnostics();
    const source = { source: sourceText };
    diagnostics.record(address, source, {
      code,
      propertyTarget: 'geometry.width',
      message: code,
    });

    diagnostics.consumerUntracked(address);
    expect(diagnostics.get(address)).toBeUndefined();
    diagnostics.consumerTracked(address, source);
    expect(diagnostics.get(address)).toMatchObject({
      code,
      target: 'geometry.width',
      consumerAddress: address,
    });
    diagnostics.consumerUntracked(address);
    diagnostics.consumerTracked(address, {
      source: `${sourceText}\u0000changed`,
    });
    expect(diagnostics.get(address)).toBeUndefined();
  },
);

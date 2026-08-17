import { expectTypeOf, test } from 'vitest';
import type { DirectCreationInteraction } from '../../../src/nodes/typeConfig/types';

test('creation-property viewport boxes are supported by frame', () => {
  expectTypeOf<{
    readonly kind: 'viewport-box';
    readonly click: {
      readonly size: { readonly kind: 'creation-properties' };
      readonly anchor: 'center';
    };
    readonly drag: {
      readonly geometry: 'bounds';
      readonly captureContainedSiblings: true;
    };
  }>().toExtend<DirectCreationInteraction<'frame'>>();
});

test('creation-property viewport boxes are not supported by rect', () => {
  expectTypeOf<{
    readonly kind: 'viewport-box';
    readonly click: {
      readonly size: { readonly kind: 'creation-properties' };
      readonly anchor: 'center';
    };
    readonly drag: {
      readonly geometry: 'bounds';
      readonly captureContainedSiblings: true;
    };
  }>().not.toExtend<DirectCreationInteraction<'rect'>>();
});

test('creation-property viewport boxes are not supported by text', () => {
  expectTypeOf<{
    readonly kind: 'viewport-box';
    readonly click: {
      readonly size: { readonly kind: 'creation-properties' };
      readonly anchor: 'center';
    };
    readonly drag: {
      readonly geometry: 'bounds';
      readonly captureContainedSiblings: true;
    };
  }>().not.toExtend<DirectCreationInteraction<'text'>>();
});

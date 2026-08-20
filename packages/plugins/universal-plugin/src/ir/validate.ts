import { type Operation, type OperationKind } from './operation';
import { assertValidImagePaint } from '../paint';
import { isCanonicalImageAdjustments, isImageCropTransform, isImageFit } from '../image';
import { assertValidFlexChildLayout, assertValidFlexLayout } from '../flexLayout';
import { assertValidVariableValue } from '../variable';
import { SHARED_PLUGIN_DATA_NAMESPACE_PATTERN } from '@glaze/plugin-runtime';

export class InvalidOpError extends Error {
  constructor(msg: string) { super(msg); this.name = 'InvalidOpError'; }
}

const isScalar = (v: unknown): v is number | string | boolean =>
  typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';

const CONSTRAINT_VALUES = new Set(['min', 'max', 'center', 'stretch', 'scale']);
const NODE_KINDS = new Set(['rect', 'ellipse', 'frame', 'text', 'line']);
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const NUMBER_SCALARS = new Set(['x', 'y', 'width', 'height', 'rotation', 'opacity']);
const STRING_SCALARS = new Set(['name', 'blendMode']);
const BOOLEAN_SCALARS = new Set(['visible', 'locked', 'clipContent']);
const IMAGE_PROPERTY_KEYS = new Set(['fit', 'adjustments', 'cropTransform', 'tileScale']);

/**
 * Compile-time total validation ledger. Adding an Operation variant requires an
 * explicit validator decision here as well as an exhaustive switch case below.
 */
export const VALIDATED_OPERATION_KINDS = {
  create: true,
  'place-node': true,
  'create-component': true,
  'create-component-set': true,
  'create-instance': true,
  group: true,
  ungroup: true,
  'set-scalar': true,
  'set-fills': true,
  'set-strokes': true,
  'set-effects': true,
  'set-text': true,
  'set-image-properties': true,
  'set-flex-layout': true,
  'set-flex-child': true,
  'create-variable-set': true,
  'create-variable': true,
  'set-private-plugin-data': true,
  'set-shared-plugin-data': true,
  'set-corner': true,
  'set-constraints': true,
  'set-layout-grids': true,
  'set-component-property': true,
  remove: true,
} as const satisfies Record<OperationKind, true>;

/** Structural verifier for the IR — every op well-formed before it reaches a backend. */
export function validateOps(ops: readonly Operation[]): void {
  const producerCounts = new Map<string, number>();
  const producerKinds = new Map<string, 'node' | 'variable-set' | 'variable'>();
  for (const op of ops) {
    if (
      op.kind === 'create' ||
      op.kind === 'group' ||
      op.kind === 'create-component' ||
      op.kind === 'create-component-set' ||
      op.kind === 'create-instance' ||
      op.kind === 'create-variable-set' ||
      op.kind === 'create-variable'
    ) {
      producerCounts.set(op.ref, (producerCounts.get(op.ref) ?? 0) + 1);
      producerKinds.set(
        op.ref,
        op.kind === 'create-variable-set' ? 'variable-set' : op.kind === 'create-variable' ? 'variable' : 'node',
      );
    }
  }

  for (const [ref, count] of producerCounts) {
    if (count > 1) {
      throw new InvalidOpError(`ref ${JSON.stringify(ref)} is produced more than once`);
    }
  }

  const producedRefs = new Set(producerCounts.keys());
  const materializedProduced = new Set<string>();
  const removed = new Set<string>();
  ops.forEach((op, i) => {
    const at = (m: string): never => { throw new InvalidOpError(`op[${i}] ${op.kind}: ${m}`); };
    const assertUsable = (ref: string, expected: 'node' | 'variable-set' | 'variable' = 'node'): void => {
      if (removed.has(ref)) at(`ref ${JSON.stringify(ref)} was already removed earlier in this stream`);
      const producedKind = producerKinds.get(ref);
      if (producedKind !== undefined && producedKind !== expected) {
        at(`ref ${JSON.stringify(ref)} is a ${producedKind}, not a ${expected}`);
      }
      if (producedRefs.has(ref) && !materializedProduced.has(ref)) {
        at(`ref ${JSON.stringify(ref)} is used before it is materialized`);
      }
    };

    /**
     * An operation that makes ONE node out of several that already exist.
     *
     * `group` and `create-component-set` are the same shape and ask the same
     * well-formedness question — at least one member, no duplicates, the new
     * node is not its own member, a resolvable parent that is not a member, a
     * sane index. `member` names what the host calls them, so the message a
     * caller reads is about the operation they wrote.
     */
    const assertCombination = (
      ref: string,
      members: readonly string[],
      parent: string | null,
      index: number | undefined,
      member: string,
    ): void => {
      if (members.length === 0) at(`must contain at least one ${member} ref`);
      if (new Set(members).size !== members.length) at(`${member} refs must be unique`);
      if (members.includes(ref)) at(`the new ref cannot be one of its own ${member}s`);
      if (parent !== null && typeof parent !== 'string') at('parent must be a node ref or null');
      for (const memberRef of members) assertUsable(memberRef);
      if (parent !== null) {
        assertUsable(parent);
        if (members.includes(parent)) at(`parent cannot be one of the ${member}s`);
      }
      if (index !== undefined && (!Number.isInteger(index) || index < 0)) {
        at('index must be a non-negative integer');
      }
    };

    if (typeof op.ref !== 'string') at('missing ref');
    switch (op.kind) {
      case 'create':
        if (typeof op.nodeKind !== 'string') at('missing nodeKind');
        if (!NODE_KINDS.has(op.nodeKind)) at(`unknown nodeKind ${JSON.stringify(op.nodeKind)}`);
        if (op.config === null || typeof op.config !== 'object') at('config must be an object');
        materializedProduced.add(op.ref);
        break;
      case 'place-node':
        assertUsable(op.ref);
        if (op.parent !== null && typeof op.parent !== 'string') at('parent must be a node ref or null');
        if (op.parent !== null) assertUsable(op.parent);
        if (op.parent === op.ref) at('a node cannot be its own parent');
        if (op.index !== undefined && (!Number.isInteger(op.index) || op.index < 0)) {
          at('index must be a non-negative integer');
        }
        break;
      case 'create-component':
        if (op.config === null || typeof op.config !== 'object') at('config must be an object');
        materializedProduced.add(op.ref);
        break;
      case 'create-component-set':
        // A set is made BY combining — same shape as a group, and the same
        // well-formedness question, so the same check answers both.
        assertCombination(op.ref, op.variants, op.parent, op.index, 'component');
        materializedProduced.add(op.ref);
        break;
      case 'create-instance':
        if (typeof op.component !== 'string') at('missing component ref');
        if (op.component === op.ref) at('an instance cannot be an instance of itself');
        assertUsable(op.component);
        if (op.config === null || typeof op.config !== 'object') at('config must be an object');
        materializedProduced.add(op.ref);
        break;
      case 'group':
        assertCombination(op.ref, op.nodes, op.parent, op.index, 'grouped node');
        materializedProduced.add(op.ref);
        break;
      case 'ungroup':
        assertUsable(op.ref);
        removed.add(op.ref);
        break;
      case 'set-scalar':
        assertUsable(op.ref);
        if (typeof op.prop !== 'string') at('missing prop');
        if (!isScalar(op.value)) at('value must be number|string|boolean');
        if (NUMBER_SCALARS.has(op.prop) && !isFiniteNumber(op.value)) at(`${op.prop} must be a finite number`);
        if (STRING_SCALARS.has(op.prop) && typeof op.value !== 'string') at(`${op.prop} must be a string`);
        if (BOOLEAN_SCALARS.has(op.prop) && typeof op.value !== 'boolean') at(`${op.prop} must be a boolean`);
        break;
      case 'set-fills':
      case 'set-strokes':
      case 'set-effects':
        assertUsable(op.ref);
        if (!Array.isArray(op.value)) at('value must be an array');
        if (op.kind === 'set-fills') {
          for (const paint of op.value) {
            if (paint === null || typeof paint !== 'object' || typeof paint.type !== 'string') {
              at('each fill must be a paint object');
            }
            if (paint.type === 'image') {
              try {
                assertValidImagePaint(paint);
              } catch (error) {
                at(error instanceof Error ? error.message : 'invalid image paint');
              }
            }
          }
        }
        break;
      case 'set-text':
        assertUsable(op.ref);
        if (typeof op.characters !== 'string') at('characters must be a string');
        break;
      case 'set-image-properties': {
        assertUsable(op.ref);
        const value = op.value;
        if (value === null || typeof value !== 'object') at('value must be an image properties object');
        const keys = Object.keys(value);
        if (keys.length === 0) at('image properties patch must not be empty');
        if (keys.some((key) => !IMAGE_PROPERTY_KEYS.has(key))) at('image properties patch contains an unknown field');
        if (keys.some((key) => value[key as keyof typeof value] === undefined)) {
          at('image properties patch fields must be concrete; omit unchanged fields');
        }
        if (value.fit !== undefined && !isImageFit(value.fit)) {
          at('fit must be a known image fit');
        }
        if (value.adjustments !== undefined && value.adjustments !== null) {
          if (!isCanonicalImageAdjustments(value.adjustments)) {
            at('adjustments must contain exactly the seven canonical fields in [-1,1]');
          }
        }
        if (value.cropTransform !== undefined && value.cropTransform !== null) {
          if (!isImageCropTransform(value.cropTransform)) {
            at('cropTransform must contain six finite numbers');
          }
        }
        if (value.tileScale !== undefined && value.tileScale !== null) {
          if (!isFiniteNumber(value.tileScale) || value.tileScale <= 0) at('tileScale must be a finite positive number');
        }
        break;
      }
      case 'set-flex-layout':
        assertUsable(op.ref);
        // `null` is the operation "take the layout away" and has no shape to
        // validate. Whether the TARGET can hold a layout at all is a live-node
        // fact the host answers, exactly as it does for a config.
        if (op.value !== null) {
          try {
            assertValidFlexLayout(op.value);
          } catch (error) {
            at(error instanceof Error ? error.message : 'invalid flex layout');
          }
        }
        break;
      case 'set-flex-child':
        assertUsable(op.ref);
        if (typeof op.parent !== 'string') at('parent must be a node ref');
        assertUsable(op.parent);
        if (op.parent === op.ref) at('a flex child cannot be its own parent');
        try {
          assertValidFlexChildLayout(op.value);
        } catch (error) {
          at(error instanceof Error ? error.message : 'invalid flex child layout');
        }
        break;
      case 'create-variable-set':
        if (typeof op.name !== 'string' || op.name.length === 0) at('variable set name must not be empty');
        materializedProduced.add(op.ref);
        break;
      case 'create-variable':
        if (producerKinds.get(op.set) !== 'variable-set') {
          at(`variable set ref ${JSON.stringify(op.set)} must be created in this stream`);
        }
        assertUsable(op.set, 'variable-set');
        if (typeof op.name !== 'string' || op.name.length === 0) at('variable name must not be empty');
        try {
          assertValidVariableValue(op.value);
        } catch (error) {
          at(error instanceof Error ? error.message : 'invalid variable value');
        }
        materializedProduced.add(op.ref);
        break;
      case 'set-private-plugin-data':
        assertUsable(op.ref);
        if (typeof op.key !== 'string' || op.key.length === 0 || op.key.includes('\0'))
          at('plugin-data key must be non-empty and contain no NUL');
        if (typeof op.value !== 'string') at('plugin-data value must be a string');
        break;
      case 'set-shared-plugin-data':
        assertUsable(op.ref);
        if (typeof op.namespace !== 'string' || !SHARED_PLUGIN_DATA_NAMESPACE_PATTERN.test(op.namespace))
          at('invalid shared plugin-data namespace');
        if (typeof op.key !== 'string' || op.key.length === 0 || op.key.includes('\0'))
          at('plugin-data key must be non-empty and contain no NUL');
        if (typeof op.value !== 'string') at('plugin-data value must be a string');
        break;
      case 'set-corner':
        assertUsable(op.ref);
        if (
          !(isFiniteNumber(op.value) ||
            (Array.isArray(op.value) && op.value.length === 4 && op.value.every(isFiniteNumber)))
        ) at('value must be a finite number or a four-number tuple');
        break;
      case 'set-constraints':
        assertUsable(op.ref);
        if (op.value === null || typeof op.value !== 'object') at('value must be a {horizontal,vertical} object');
        else if (typeof op.value.horizontal !== 'string' || typeof op.value.vertical !== 'string') {
          at('horizontal/vertical must be constraint strings');
        }
        else if (!CONSTRAINT_VALUES.has(op.value.horizontal) || !CONSTRAINT_VALUES.has(op.value.vertical)) {
          at('horizontal/vertical must be known constraint values');
        }
        break;
      case 'set-layout-grids':
        assertUsable(op.ref);
        if (!Array.isArray(op.value)) at('value must be a LayoutGrid[] array');
        else if (op.value.some((g) => g === null || typeof g !== 'object' || typeof g.pattern !== 'string')) {
          at('each grid must be an object with a string pattern');
        }
        break;
      case 'set-component-property':
        assertUsable(op.ref);
        if (typeof op.defId !== 'string') at('missing defId');
        if (typeof op.value !== 'string' && typeof op.value !== 'boolean') at('value must be string|boolean');
        break;
      case 'remove':
        assertUsable(op.ref);
        removed.add(op.ref);
        break;
      default: {
        const _never: never = op;
        throw new InvalidOpError(`unknown op kind: ${JSON.stringify(_never)}`);
      }
    }
  });
}

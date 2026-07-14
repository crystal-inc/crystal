import { type Operation, type OperationKind } from './operation';

export class InvalidOpError extends Error {
  constructor(msg: string) { super(msg); this.name = 'InvalidOpError'; }
}

const isScalar = (v: unknown): v is number | string | boolean =>
  typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';

const CONSTRAINT_VALUES = new Set(['min', 'max', 'center', 'stretch', 'scale']);
const NODE_KINDS = new Set(['rect', 'ellipse', 'frame', 'text', 'line']);
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const NUMBER_SCALARS = new Set(['x', 'y', 'width', 'height', 'rotation', 'opacity']);
const STRING_SCALARS = new Set(['name', 'blendMode', 'characters']);
const BOOLEAN_SCALARS = new Set(['visible', 'locked', 'clipContent']);

/**
 * Compile-time total validation ledger. Adding an Operation variant requires an
 * explicit validator decision here as well as an exhaustive switch case below.
 */
export const VALIDATED_OPERATION_KINDS = {
  create: true,
  'set-scalar': true,
  'set-fills': true,
  'set-strokes': true,
  'set-effects': true,
  'set-corner': true,
  'set-constraints': true,
  'set-layout-grids': true,
  'set-component-property': true,
  remove: true,
} as const satisfies Record<OperationKind, true>;

/** Structural verifier for the IR — every op well-formed before it reaches a backend. */
export function validateOps(ops: readonly Operation[]): void {
  const removed = new Set<string>();
  ops.forEach((op, i) => {
    const at = (m: string): never => { throw new InvalidOpError(`op[${i}] ${op.kind}: ${m}`); };
    if (typeof op.ref !== 'string') at('missing ref');
    if (removed.has(op.ref)) at('ref was already removed earlier in this stream');
    switch (op.kind) {
      case 'create':
        if (typeof op.nodeKind !== 'string') at('missing nodeKind');
        if (!NODE_KINDS.has(op.nodeKind)) at(`unknown nodeKind ${JSON.stringify(op.nodeKind)}`);
        if (op.config === null || typeof op.config !== 'object') at('config must be an object');
        break;
      case 'set-scalar':
        if (typeof op.prop !== 'string') at('missing prop');
        if (!isScalar(op.value)) at('value must be number|string|boolean');
        if (NUMBER_SCALARS.has(op.prop) && !isFiniteNumber(op.value)) at(`${op.prop} must be a finite number`);
        if (STRING_SCALARS.has(op.prop) && typeof op.value !== 'string') at(`${op.prop} must be a string`);
        if (BOOLEAN_SCALARS.has(op.prop) && typeof op.value !== 'boolean') at(`${op.prop} must be a boolean`);
        break;
      case 'set-fills':
      case 'set-strokes':
      case 'set-effects':
        if (!Array.isArray(op.value)) at('value must be an array');
        break;
      case 'set-corner':
        if (
          !(isFiniteNumber(op.value) ||
            (Array.isArray(op.value) && op.value.length === 4 && op.value.every(isFiniteNumber)))
        ) at('value must be a finite number or a four-number tuple');
        break;
      case 'set-constraints':
        if (op.value === null || typeof op.value !== 'object') at('value must be a {horizontal,vertical} object');
        else if (typeof op.value.horizontal !== 'string' || typeof op.value.vertical !== 'string') {
          at('horizontal/vertical must be constraint strings');
        }
        else if (!CONSTRAINT_VALUES.has(op.value.horizontal) || !CONSTRAINT_VALUES.has(op.value.vertical)) {
          at('horizontal/vertical must be known constraint values');
        }
        break;
      case 'set-layout-grids':
        if (!Array.isArray(op.value)) at('value must be a LayoutGrid[] array');
        else if (op.value.some((g) => g === null || typeof g !== 'object' || typeof g.pattern !== 'string')) {
          at('each grid must be an object with a string pattern');
        }
        break;
      case 'set-component-property':
        if (typeof op.defId !== 'string') at('missing defId');
        if (typeof op.value !== 'string' && typeof op.value !== 'boolean') at('value must be string|boolean');
        break;
      case 'remove':
        removed.add(op.ref);
        break;
      default: {
        const _never: never = op;
        throw new InvalidOpError(`unknown op kind: ${JSON.stringify(_never)}`);
      }
    }
  });
}

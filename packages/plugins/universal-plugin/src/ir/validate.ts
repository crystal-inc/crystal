import { type Operation } from './operation';

export class InvalidOpError extends Error {
  constructor(msg: string) { super(msg); this.name = 'InvalidOpError'; }
}

const isScalar = (v: unknown): v is number | string | boolean =>
  typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';

/** Structural verifier for the IR — every op well-formed before it reaches a backend. */
export function validateOps(ops: readonly Operation[]): void {
  ops.forEach((op, i) => {
    const at = (m: string): never => { throw new InvalidOpError(`op[${i}] ${op.kind}: ${m}`); };
    if (typeof op.ref !== 'string') at('missing ref');
    switch (op.kind) {
      case 'create':
        if (typeof op.nodeKind !== 'string') at('missing nodeKind');
        if (op.config === null || typeof op.config !== 'object') at('config must be an object');
        break;
      case 'set-scalar':
        if (typeof op.prop !== 'string') at('missing prop');
        if (!isScalar(op.value)) at('value must be number|string|boolean');
        break;
      case 'set-fills':
      case 'set-strokes':
      case 'set-effects':
        if (!Array.isArray(op.value)) at('value must be an array');
        break;
      case 'set-corner':
        if (!(typeof op.value === 'number' || Array.isArray(op.value))) at('value must be number|tuple');
        break;
      case 'set-constraints':
        if (op.value === null || typeof op.value !== 'object') at('value must be a {horizontal,vertical} object');
        else if (typeof op.value.horizontal !== 'string' || typeof op.value.vertical !== 'string') {
          at('horizontal/vertical must be constraint strings');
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
        break;
      default: {
        const _never: never = op;
        throw new InvalidOpError(`unknown op kind: ${JSON.stringify(_never)}`);
      }
    }
  });
}

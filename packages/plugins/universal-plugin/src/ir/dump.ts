import { type Operation } from './operation';

/** Compact one-line summary of a single op. Pure, dependency-free. */
function lineForOp(op: Operation): string {
  switch (op.kind) {
    case 'create':
      return `create ${op.nodeKind} ${op.ref} {${Object.keys(op.config).join(',')}}`;
    case 'place-node':
      return `place-node ${op.ref} parent=${op.parent ?? '<root>'}${op.index === undefined ? '' : ` index=${op.index}`}`;
    case 'create-component':
      return `create-component ${op.ref} {${Object.keys(op.config).join(',')}}`;
    case 'create-component-set':
      return `create-component-set ${op.ref} [${op.variants.join(',')}] parent=${op.parent ?? '<root>'}`;
    case 'create-instance':
      return `create-instance ${op.ref} of=${op.component} {${Object.keys(op.config).join(',')}}`;
    case 'group':
      return `group ${op.ref} [${op.nodes.join(',')}] parent=${op.parent ?? '<root>'}`;
    case 'ungroup':
      return `ungroup ${op.ref}`;
    case 'set-scalar':
      return `set-scalar ${op.ref} ${op.prop}=${String(op.value)}`;
    case 'set-fills':
      return `set-fills ${op.ref} [${op.value.length} paint(s)]`;
    case 'set-strokes':
      return `set-strokes ${op.ref} [${op.value.length} stroke(s)]`;
    case 'set-effects':
      return `set-effects ${op.ref} [${op.value.length} effect(s)]`;
    case 'set-text':
      return `set-text ${op.ref} ${JSON.stringify(op.characters)}`;
    case 'set-image-properties':
      return `set-image-properties ${op.ref} {${Object.keys(op.value).join(',')}}`;
    case 'set-flex-layout':
      return `set-flex-layout ${op.ref} ${op.value === null ? 'none' : op.value.mode}`;
    case 'set-flex-child':
      return `set-flex-child ${op.ref}`;
    case 'create-variable-set':
      return `create-variable-set ${op.ref} ${JSON.stringify(op.name)}`;
    case 'create-variable':
      return `create-variable ${op.ref} set=${op.set} ${op.value.type}`;
    case 'set-private-plugin-data':
      return `set-private-plugin-data ${op.ref} ${JSON.stringify(op.key)}`;
    case 'set-shared-plugin-data':
      return `set-shared-plugin-data ${op.ref} ${JSON.stringify(op.namespace)} ${JSON.stringify(op.key)}`;
    case 'set-corner':
      return `set-corner ${op.ref} ${String(op.value)}`;
    case 'set-constraints':
      return `set-constraints ${op.ref} ${op.value.horizontal}/${op.value.vertical}`;
    case 'set-layout-grids':
      return `set-layout-grids ${op.ref} [${op.value.length} grid(s)]`;
    case 'set-component-property':
      return `set-component-property ${op.ref} ${op.defId}=${String(op.value)}`;
    case 'remove':
      return `remove ${op.ref}`;
    default: {
      const _never: never = op;
      return _never;
    }
  }
}

/** Deterministic, human-readable dump of an op stream — one line per op. */
export function dumpOps(ops: readonly Operation[]): string {
  return ops.map(lineForOp).join('\n');
}

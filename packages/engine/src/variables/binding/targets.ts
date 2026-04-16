export type BindingTarget =
  | { kind: 'transform'; field: 'width' | 'height' | 'x' | 'y' }
  | { kind: 'appearance'; field: 'opacity' }
  | { kind: 'appearance-visibility' }
  | { kind: 'fill'; fillKey: string; field: 'paint' | 'opacity' }
  | { kind: 'stroke'; strokeKey: string; field: 'paint' | 'opacity' | 'width' }
  | { kind: 'effect'; effectKey: string; field: 'color' | 'radius' | 'offsetX' | 'offsetY' | 'spread' }
  | { kind: 'cornerRadius'; field: 'all' | 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft' }
  | { kind: 'text'; field: 'content' | 'fontSize' | 'fontWeight' | 'lineHeight' | 'letterSpacing' | 'fontFamily' | 'textCase' | 'textDecoration' | 'paragraphSpacing' };

export function bindingTargetKey(target: BindingTarget): string {
  switch (target.kind) {
    case 'transform': return `transform:${target.field}`;
    case 'appearance': return `appearance:${target.field}`;
    case 'appearance-visibility': return 'appearance-visibility';
    case 'fill': return `fill:${target.fillKey}:${target.field}`;
    case 'stroke': return `stroke:${target.strokeKey}:${target.field}`;
    case 'effect': return `effect:${target.effectKey}:${target.field}`;
    case 'cornerRadius': return `cornerRadius:${target.field}`;
    case 'text': return `text:${target.field}`;
  }
}

export function parseBindingTargetKey(key: string): BindingTarget {
  const parts = key.split(':');
  const kind = parts[0];
  switch (kind) {
    case 'transform': return { kind: 'transform', field: parts[1] as any };
    case 'appearance': return { kind: 'appearance', field: parts[1] as any };
    case 'appearance-visibility': return { kind: 'appearance-visibility' };
    case 'fill': return { kind: 'fill', fillKey: parts[1]!, field: parts[2] as any };
    case 'stroke': return { kind: 'stroke', strokeKey: parts[1]!, field: parts[2] as any };
    case 'effect': return { kind: 'effect', effectKey: parts[1]!, field: parts[2] as any };
    case 'cornerRadius': return { kind: 'cornerRadius', field: parts[1] as any };
    case 'text': return { kind: 'text', field: parts[1] as any };
    default: throw new Error(`Unknown binding target kind: ${kind}`);
  }
}

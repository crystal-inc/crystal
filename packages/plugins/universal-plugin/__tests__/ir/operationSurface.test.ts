import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../src/capabilities/descriptor';
import { OPERATION_ROUTE_KINDS } from '../../src/ir/route';
import { VALIDATED_OPERATION_KINDS } from '../../src/ir/validate';

const LANDED_OPERATION_METHODS = [
  'node.remove',
  'node.reparent',
  'node.group',
  'node.ungroup',
  'text.setCharacters',
  'node.imageFill',
  'node.imageAdjust',
  'node.autoLayoutFlex',
  'node.autoLayoutFlexChild',
] as const;

describe('landed neutral operation surface', () => {
  it.each(LANDED_OPERATION_METHODS)('%s has one complete public operation route', (method) => {
    const descriptor = CAPABILITIES.find((candidate) => candidate.method === method);
    expect(descriptor, `${method}: capability descriptor`).toBeDefined();
    expect(descriptor?.route, `${method}: public neutral route`).toBe('operation');
    if (descriptor?.route !== 'operation') return;

    expect(VALIDATED_OPERATION_KINDS[descriptor.op], `${method}: structural validator`).toBe(true);
    expect(OPERATION_ROUTE_KINDS[descriptor.op], `${method}: operation routing`).not.toBe('internal');
    expect(Object.keys(descriptor.hosts).sort()).toEqual(['crystal', 'figma', 'penpot']);
  });
});

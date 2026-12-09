import { describe, expect, it } from 'vitest';
import {
  encodeSourceIRTransfer,
  reviveSourceIR,
  reviveSourceIRSteps,
  validateSourceIR,
  type SourceImportIR,
} from '../../../src/import';
import {
  buildTextDocFragment,
  textFragmentToPmJson,
  type BaseNode,
} from '../../../src/nodes';
import { createTestNode } from '../../../src/testing';

function textNode(id: string, parentId: string, words: string): BaseNode {
  const node = createTestNode('text');
  return {
    ...node,
    id,
    parentId,
    components: {
      ...node.components,
      text: {
        ...node.components.text!,
        doc: buildTextDocFragment([
          {
            runs: [
              {
                text: words,
                marks: [
                  { type: 'fontSize', attrs: { value: 18, tokenRef: null } },
                ],
              },
            ],
          },
        ]),
      },
    },
  };
}

function sampleIR(): SourceImportIR {
  const frame = { ...createTestNode('frame'), id: 'root', parentId: null };
  const texts = Array.from({ length: 20 }, (_, i) =>
    textNode(`t${i}`, 'root', `line ${i}`),
  );
  const asset = new Uint8Array([1, 2, 3, 4]);
  const font = new Uint8Array([9, 9, 9]);
  return {
    pages: [
      {
        meta: { name: 'Page 1' },
        nodes: [frame, ...texts],
        rootIds: ['root'],
        imageNodeAssets: new Map(),
      },
    ],
    assets: new Map([['a', asset]]),
    fonts: [{ id: 'f', family: 'F', weight: 400, italic: false, bytes: font }],
    warnings: [
      { feature: 'Layer type', reason: 'Unsupported mask dropped' },
      { nodeId: 't1', feature: 'x', reason: 'y' },
    ],
  };
}

const textJson = (ir: SourceImportIR) =>
  ir.pages[0]!.nodes.map((node) =>
    node.components.text
      ? textFragmentToPmJson(node.components.text.doc)
      : null,
  );

describe('source IR transfer', () => {
  it('survives a structured clone, buffers transferred, bodies intact', () => {
    const ir = sampleIR();
    const expected = textJson(ir);
    const validation = validateSourceIR(ir);
    const { ir: wire, transfer } = encodeSourceIRTransfer(ir);
    expect(transfer).toHaveLength(2);
    const cloned = structuredClone(wire, { transfer });
    // Moved, not copied.
    expect(transfer.every((buffer) => buffer.byteLength === 0)).toBe(true);
    const revived = reviveSourceIR(cloned);
    expect(textJson(revived)).toEqual(expected);
    expect([...revived.assets.get('a')!]).toEqual([1, 2, 3, 4]);
    expect([...revived.fonts![0]!.bytes]).toEqual([9, 9, 9]);
    expect(revived.warnings).toStrictEqual(ir.warnings);
    expect(revived.pages[0]!.rootIds).toEqual(['root']);
    expect(validateSourceIR(revived)).toEqual(validation);
  });

  it('suspends between text bodies', () => {
    const { ir: wire } = encodeSourceIRTransfer(sampleIR());
    const steps = reviveSourceIRSteps(structuredClone(wire));
    let suspended = 0;
    while (!steps.next().done) suspended += 1;
    expect(suspended).toBeGreaterThan(1);
  });

  it('lists a buffer shared by two arrays once', () => {
    const ir = sampleIR();
    const shared = new Uint8Array(8);
    const withShared: SourceImportIR = {
      ...ir,
      assets: new Map([
        ['a', shared.subarray(0, 4)],
        ['b', shared.subarray(4)],
      ]),
      fonts: [],
    };
    const { transfer } = encodeSourceIRTransfer(withShared);
    expect(transfer).toEqual([shared.buffer]);
  });
});

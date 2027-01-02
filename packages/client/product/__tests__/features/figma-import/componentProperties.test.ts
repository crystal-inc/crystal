import { describe, it, expect } from 'vitest';
import {
  convertFigmaTree,
  buildComponentLibrary,
} from '@/features/figma-import/convertNode';
import {
  createWarningCollector,
  type ImportWarning,
} from '@/features/figma-import/importWarnings';
import { treeNode } from './_fixtures';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';
import type {
  FigmaComponentPropDef,
  FigmaGUID,
} from '@/features/figma-import/parseFigFile';
import type { BaseNode, ComponentPropertyDef } from '@repo/engine/nodes';

const g = (localID: number): FigmaGUID => ({ sessionID: 0, localID });
const tx = (x: number, y: number) => ({
  m00: 1,
  m01: 0,
  m02: x,
  m10: 0,
  m11: 1,
  m12: y,
});

/** Build a commandsBlob from [tag, ...floats] tuples (1=MOVE 2=LINE 0=CLOSE). */
function cmdBlob(...cmds: number[][]): Uint8Array {
  const size = cmds.reduce((n, c) => n + 1 + (c.length - 1) * 4, 0);
  const bytes = new Uint8Array(size);
  const dv = new DataView(bytes.buffer);
  let o = 0;
  for (const [tag, ...fl] of cmds) {
    bytes[o++] = tag!;
    for (const f of fl) {
      dv.setFloat32(o, f, true);
      o += 4;
    }
  }
  return bytes;
}
const triangle = () => cmdBlob([1, 0, 0], [2, 10, 0], [2, 0, 10], [0]); // bbox 0,0,10,10 / 3 verts

/** Run conversion with a live warning collector. */
function convert(nodes: FigmaTreeNode[], library?: Map<string, FigmaTreeNode>) {
  const collector = createWarningCollector();
  const result = convertFigmaTree(
    nodes,
    [{ bytes: triangle() }],
    new Map(),
    library,
    collector.push,
  );
  return { ...result, warnings: collector.warnings };
}
const byName = (nodes: BaseNode[], name: string) =>
  nodes.find((n) => n.name === name)!;
const defsOf = (set: BaseNode): ComponentPropertyDef[] =>
  set.components.componentPropertyDefs?.definitions ?? [];
const cpWarn = (warnings: ImportWarning[]) =>
  warnings.filter((w) => w.feature === 'Component property');

const star = treeNode('COMPONENT', 'Star', { guid: g(60) }, [
  treeNode('RECTANGLE', 'Star shape', { guid: g(61) }),
]);
const THREE_PROPERTIES: FigmaComponentPropDef[] = [
  {
    id: g(100),
    name: 'Shows icon',
    type: 'BOOL',
    initialValue: { boolValue: true },
  },
  {
    id: g(101),
    name: 'Label',
    type: 'TEXT',
    initialValue: { textValue: { characters: 'x' } },
  },
  {
    id: g(102),
    name: 'Icon',
    type: 'INSTANCE_SWAP',
    initialValue: { guidValue: g(60) },
  },
];
/** A component with a layer bound to each of three properties, which its set
 *  need not define. */
const host = (componentPropDefs: FigmaComponentPropDef[]) =>
  treeNode('COMPONENT_SET', 'Button', { guid: g(10), componentPropDefs }, [
    treeNode('COMPONENT', 'Default', { guid: g(1) }, [
      treeNode('RECTANGLE', 'icon', {
        guid: g(20),
        componentPropRefs: [
          { defID: g(100), componentPropNodeField: 'VISIBLE' },
        ],
      }),
      treeNode('TEXT', 'label', {
        guid: g(21),
        textData: { characters: 'x' },
        componentPropRefs: [
          { defID: g(101), componentPropNodeField: 'TEXT_DATA' },
        ],
      }),
      treeNode('INSTANCE', 'nested', {
        guid: g(22),
        symbolData: { symbolID: g(60) },
        componentPropRefs: [
          { defID: g(102), componentPropNodeField: 'OVERRIDDEN_SYMBOL_ID' },
        ],
      }),
    ]),
  ]);

// ── Explicit variant axes and typed defs ────────────────────────────────────

describe('component-property import: explicit axes + typed defs', () => {
  it('establishes stable axes and coordinates once at the import boundary', () => {
    const set = treeNode('COMPONENT_SET', 'Button', { guid: g(10) }, [
      treeNode('COMPONENT', 'Size=Small, State=Default', { guid: g(1) }),
      treeNode('COMPONENT', 'Size=Large, State=Hover', { guid: g(2) }),
    ]);
    const { nodes } = convert([set]);
    const importedSet = byName(nodes, 'Button');
    const [size, state] = importedSet.components.componentSet!.variantAxes;
    expect(size).toMatchObject({
      name: 'Size',
      values: ['Small', 'Large'],
      defaultValue: 'Small',
    });
    expect(state).toMatchObject({
      name: 'State',
      values: ['Default', 'Hover'],
      defaultValue: 'Default',
    });
    expect(size!.id).not.toBe(size!.name);
    expect(state!.id).not.toBe(state!.name);
    expect(
      byName(nodes, 'Size=Large, State=Hover').components.componentVariant,
    ).toEqual({ coordinates: { [size!.id]: 'Large', [state!.id]: 'Hover' } });
    expect(importedSet.components.componentPropertyDefs).toBeUndefined();
  });

  it('maps a BOOLEAN def and merges it after the variant axes', () => {
    const set = treeNode(
      'COMPONENT_SET',
      'Button',
      {
        guid: g(10),
        componentPropDefs: [
          {
            id: g(100),
            name: 'Show icon#1:0',
            type: 'BOOL',
            initialValue: { boolValue: true },
          },
        ],
      },
      [
        treeNode('COMPONENT', 'State=Default', { guid: g(1) }),
        treeNode('COMPONENT', 'State=Hover', { guid: g(2) }),
      ],
    );
    const { nodes } = convert([set]);
    const defs = defsOf(byName(nodes, 'Button'));

    expect(
      byName(nodes, 'Button').components.componentSet!.variantAxes,
    ).toHaveLength(1);
    const bool = defs.find((d) => d.id === 'cpd:0:100')!;
    // #1:0 suffix stripped for display; stable id derived from the def GUID.
    expect(bool).toMatchObject({
      id: 'cpd:0:100',
      name: 'Show icon',
      type: 'boolean',
      defaultValue: true,
    });
  });

  it('maps a TEXT def with its default characters', () => {
    const set = treeNode(
      'COMPONENT_SET',
      'Card',
      {
        guid: g(10),
        componentPropDefs: [
          {
            id: g(101),
            name: 'Label',
            type: 'TEXT',
            initialValue: { textValue: { characters: 'Hi' } },
          },
        ],
      },
      [treeNode('COMPONENT', 'Default', { guid: g(1) })],
    );
    const { nodes } = convert([set]);
    const label = defsOf(byName(nodes, 'Card')).find(
      (d) => d.id === 'cpd:0:101',
    )!;
    expect(label).toMatchObject({
      type: 'text',
      name: 'Label',
      defaultValue: 'Hi',
    });
  });

  it('maps an INSTANCE_SWAP def, resolving its default target to a componentSet id', () => {
    const iconSet = treeNode('COMPONENT_SET', 'IconSet', { guid: g(50) }, [
      treeNode('COMPONENT', 'IconA', { guid: g(51), componentKey: 'keyA' }),
    ]);
    const host = treeNode(
      'COMPONENT_SET',
      'Host',
      {
        guid: g(10),
        componentPropDefs: [
          {
            id: g(102),
            name: 'Icon',
            type: 'INSTANCE_SWAP',
            initialValue: { guidValue: g(51) },
            preferredValues: { stringValues: ['keyA', 'missing-key'] },
          },
        ],
      },
      [treeNode('COMPONENT', 'Default', { guid: g(1) })],
    );

    const { nodes, warnings } = convert([iconSet, host]);
    const iconSetNode = byName(nodes, 'IconSet');
    const swap = defsOf(byName(nodes, 'Host')).find(
      (d) => d.id === 'cpd:0:102',
    )!;
    expect(swap).toMatchObject({
      type: 'instanceSwap',
      name: 'Icon',
      defaultValue: iconSetNode.id,
      preferredValues: [iconSetNode.id],
    });
    expect(
      cpWarn(warnings).some((w) => /preferred.*missing-key/i.test(w.reason)),
    ).toBe(true);
  });

  it('attaches typed defs of a STANDALONE component onto its synthetic set', () => {
    const standalone = treeNode('COMPONENT', 'Chip', {
      guid: g(1),
      componentPropDefs: [
        {
          id: g(100),
          name: 'On',
          type: 'BOOL',
          initialValue: { boolValue: false },
        },
      ],
    });
    const { nodes } = convert([standalone]);
    const syntheticSet = nodes.find((n) => n.components.componentSet)!;
    expect(
      defsOf(syntheticSet).find((d) => d.id === 'cpd:0:100'),
    ).toMatchObject({ type: 'boolean', name: 'On' });
  });

  it('leaves componentPropertyDefs unset for an opaque set with no axes or typed defs', () => {
    const set = treeNode('COMPONENT_SET', 'Opaque', { guid: g(10) }, [
      treeNode('COMPONENT', 'Variant 1', { guid: g(1) }),
      treeNode('COMPONENT', 'Variant 2', { guid: g(2) }),
    ]);
    const { nodes } = convert([set]);
    expect(
      byName(nodes, 'Opaque').components.componentPropertyDefs,
    ).toBeUndefined();
  });
});

// ── Child refs → componentPropertyRefs ──────────────────────────────────────

describe('component-property import: child refs', () => {
  it('maps VISIBLE / TEXT_DATA / OVERRIDDEN_SYMBOL_ID node fields onto refs', () => {
    const { nodes } = convert([host(THREE_PROPERTIES), star]);

    expect(byName(nodes, 'icon').components.componentPropertyRefs).toEqual({
      visible: 'cpd:0:100',
    });
    expect(byName(nodes, 'label').components.componentPropertyRefs).toEqual({
      characters: 'cpd:0:101',
    });
    expect(byName(nodes, 'nested').components.componentPropertyRefs).toEqual({
      mainComponent: 'cpd:0:102',
    });
  });

  it('defines a property the file leaves undefined by the layer that follows it', () => {
    const elsewhere = treeNode('COMPONENT', 'Elsewhere', {
      guid: g(70),
      componentPropDefs: [THREE_PROPERTIES[0]!],
    });
    const use = treeNode('INSTANCE', 'Use', {
      guid: g(200),
      symbolData: { symbolID: g(1) },
      componentPropAssignments: [
        { defID: g(101), value: { textValue: { characters: 'Hello' } } },
      ],
    });
    const { nodes, warnings } = convert([host([]), star, elsewhere, use]);
    expect(defsOf(byName(nodes, 'Button'))).toEqual([
      // Its name is known from a component that does define it.
      {
        id: 'cpd:0:100',
        name: 'Shows icon',
        type: 'boolean',
        defaultValue: true,
      },
      { id: 'cpd:0:101', name: 'label', type: 'text', defaultValue: 'x' },
    ]);
    expect(byName(nodes, 'label').components.componentPropertyRefs).toEqual({
      characters: 'cpd:0:101',
    });
    expect(byName(nodes, 'Use').components.componentProperties).toEqual({
      values: { 'cpd:0:101': 'Hello' },
    });
    expect(warnings).toEqual([]);
  });

  it('lets no layer follow an undefined property that shows something else', () => {
    const variant = (id: number, characters: string, visible: boolean) =>
      treeNode('COMPONENT', `Kind=${characters}`, { guid: g(id) }, [
        treeNode('TEXT', `${characters} label`, {
          textData: { characters },
          componentPropRefs: [
            { defID: g(101), componentPropNodeField: 'TEXT_DATA' },
          ],
        }),
        treeNode('RECTANGLE', `${characters} dot`, {
          visible,
          componentPropRefs: [
            { defID: g(100), componentPropNodeField: 'VISIBLE' },
          ],
        }),
      ]);
    const { nodes } = convert([
      treeNode('COMPONENT_SET', 'Button', { guid: g(10) }, [
        variant(1, 'Buy', true),
        variant(2, 'Sell', false),
      ]),
    ]);
    const refsOf = (name: string) =>
      byName(nodes, name).components.componentPropertyRefs;
    expect(refsOf('Buy label')).toEqual({ characters: 'cpd:0:101' });
    expect(refsOf('Buy dot')).toEqual({ visible: 'cpd:0:100' });
    expect(refsOf('Sell label')).toBeUndefined();
    expect(refsOf('Sell dot')).toBeUndefined();
  });

  it('binds no layer outside of a component', () => {
    const library = buildComponentLibrary([
      treeNode('CANVAS', 'lib', {}, [host(THREE_PROPERTIES), star]),
    ]);
    const use = treeNode('INSTANCE', 'Use', {
      guid: g(200),
      symbolData: { symbolID: g(1) },
      componentPropAssignments: [
        { defID: g(100), value: { boolValue: false } },
        { defID: g(101), value: { textValue: { characters: 'Hello' } } },
      ],
    });
    const bound = treeNode('RECTANGLE', 'Alone', {
      componentPropRefs: [{ defID: g(100), componentPropNodeField: 'VISIBLE' }],
    });
    const { nodes } = convert([use, bound], library);
    expect(byName(nodes, 'icon').components.appearance.visible).toBe(false);
    for (const { name, components } of nodes)
      expect(
        [components.componentPropertyRefs, components.componentProperties],
        name,
      ).toEqual([undefined, undefined]);
  });

  it('skips a deleted ref', () => {
    const set = treeNode('COMPONENT_SET', 'S', { guid: g(10) }, [
      treeNode('COMPONENT', 'Default', { guid: g(1) }, [
        treeNode('RECTANGLE', 'r', {
          guid: g(20),
          componentPropRefs: [
            {
              defID: g(100),
              componentPropNodeField: 'VISIBLE',
              isDeleted: true,
            },
          ],
        }),
      ]),
    ]);
    const { nodes } = convert([set]);
    expect(byName(nodes, 'r').components.componentPropertyRefs).toBeUndefined();
  });
});

// ── Instance assignments → componentProperties.values ───────────────────────

describe('component-property import: instance values', () => {
  it('maps componentPropAssignments (bool + text) onto componentProperties.values', () => {
    const instance = treeNode('INSTANCE', 'Use', {
      guid: g(200),
      symbolData: { symbolID: g(1) },
      componentPropAssignments: [
        { defID: g(100), value: { boolValue: false } },
        { defID: g(101), value: { textValue: { characters: 'Hello' } } },
        // A property no layer of its component follows.
        { defID: g(109), value: { boolValue: false } },
      ],
    });
    const { nodes } = convert([host(THREE_PROPERTIES), star, instance]);
    expect(byName(nodes, 'Use').components.componentProperties).toEqual({
      values: { 'cpd:0:100': false, 'cpd:0:101': 'Hello' },
    });
  });

  it('resolves an instance-swap assignment value to a componentSet id', () => {
    const iconSet = treeNode('COMPONENT_SET', 'IconSet', { guid: g(50) }, [
      treeNode('COMPONENT', 'IconA', { guid: g(51) }),
    ]);
    const instance = treeNode('INSTANCE', 'Use', {
      guid: g(200),
      symbolData: { symbolID: g(1) },
      componentPropAssignments: [
        { defID: g(102), value: { guidValue: g(51) } },
      ],
    });
    const { nodes } = convert([
      host(THREE_PROPERTIES),
      star,
      iconSet,
      instance,
    ]);
    const iconSetNode = byName(nodes, 'IconSet');
    expect(
      byName(nodes, 'Use').components.componentProperties!.values['cpd:0:102'],
    ).toBe(iconSetNode.id);
  });
});

// ── symbolOverrides on an instance written out as layers ───────────────────

describe('component-property import: instance symbol overrides', () => {
  // Component "Icon" 24×24 with a single vector "glyph" (triangle geometry, blob 0).
  function iconLibrary() {
    const glyph = treeNode('VECTOR', 'glyph', {
      guid: g(52),
      overrideKey: g(152),
      transform: tx(0, 0),
      size: { x: 10, y: 10 },
      fillGeometry: [{ commandsBlob: 0 }],
      fillPaints: [
        { type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, visible: true },
      ],
    });
    const comp = treeNode(
      'COMPONENT',
      'Icon',
      { guid: g(50), size: { x: 24, y: 24 } },
      [glyph],
    );
    return buildComponentLibrary([treeNode('CANVAS', 'lib', {}, [comp])]);
  }

  it('applies a visible=false override by hiding the layer it names', () => {
    const instance = treeNode('INSTANCE', 'Use', {
      guid: g(200),
      size: { x: 24, y: 24 },
      symbolData: {
        symbolID: g(50),
        symbolOverrides: [{ guidPath: { guids: [g(152)] }, visible: false }],
      },
      derivedSymbolData: [
        {
          guidPath: { guids: [g(152)] },
          size: { x: 10, y: 10 },
          transform: tx(0, 0),
          fillGeometry: [{ commandsBlob: 0 }],
        },
      ],
    });
    const { nodes } = convert([instance], iconLibrary());
    expect(byName(nodes, 'glyph').components.appearance.visible).toBe(false);
  });

  it('applies a text override and a component swap', () => {
    const icon = (id: number, name: string) =>
      treeNode('COMPONENT', name, { guid: g(id) }, [
        treeNode('RECTANGLE', `${name} shape`, {}),
      ]);
    const component = treeNode('COMPONENT', 'Row', { guid: g(70) }, [
      treeNode('TEXT', 'label', {
        guid: g(71),
        textData: { characters: 'Label' },
      }),
      treeNode('INSTANCE', 'icon', {
        guid: g(72),
        symbolData: { symbolID: g(80) },
      }),
    ]);
    const library = buildComponentLibrary([
      treeNode('CANVAS', 'lib', {}, [
        component,
        icon(80, 'Star'),
        icon(81, 'Heart'),
      ]),
    ]);
    const instance = treeNode('INSTANCE', 'Use', {
      guid: g(200),
      symbolData: {
        symbolID: g(70),
        symbolOverrides: [
          { guidPath: { guids: [g(71)] }, textData: { characters: 'Name' } },
          { guidPath: { guids: [g(72)] }, overriddenSymbolID: g(81) },
        ],
      },
    });
    const { nodes, warnings } = convert([instance], library);
    expect(JSON.stringify(byName(nodes, 'label').components.text)).toContain(
      'Name',
    );
    expect(byName(nodes, 'Heart shape')).toBeDefined();
    expect(byName(nodes, 'Star shape')).toBeUndefined();
    expect(warnings).toEqual([]);
  });
});

// ── Never-silent: unmappable kinds warn ────────────────────────────────────

describe('component-property import: lossy-report (unmappable kinds)', () => {
  it('warns for a COLOR component-property def (no crystal equivalent)', () => {
    const set = treeNode(
      'COMPONENT_SET',
      'S',
      {
        guid: g(10),
        componentPropDefs: [
          {
            id: g(100),
            name: 'Tint',
            type: 'COLOR',
            initialValue: { guidValue: g(999) },
          },
        ],
      },
      [treeNode('COMPONENT', 'Default', { guid: g(1) })],
    );
    const { nodes, warnings } = convert([set]);
    expect(
      cpWarn(warnings).some(
        (w) =>
          w.reason.includes('unsupported type') && w.reason.includes('COLOR'),
      ),
    ).toBe(true);
    expect(defsOf(byName(nodes, 'S')).some((d) => d.id === 'cpd:0:100')).toBe(
      false,
    );
  });

  it('warns for an INHERIT_FILL_STYLE_ID ref field (no crystal equivalent)', () => {
    const set = treeNode('COMPONENT_SET', 'S', { guid: g(10) }, [
      treeNode('COMPONENT', 'Default', { guid: g(1) }, [
        treeNode('RECTANGLE', 'r', {
          guid: g(20),
          componentPropRefs: [
            { defID: g(100), componentPropNodeField: 'INHERIT_FILL_STYLE_ID' },
          ],
        }),
      ]),
    ]);
    const { nodes, warnings } = convert([set]);
    expect(
      cpWarn(warnings).some((w) => w.reason.includes('INHERIT_FILL_STYLE_ID')),
    ).toBe(true);
    expect(byName(nodes, 'r').components.componentPropertyRefs).toBeUndefined();
  });

  it('warns when an instance swap value cannot be resolved to a component', () => {
    const instance = treeNode('INSTANCE', 'Use', {
      guid: g(200),
      componentPropAssignments: [
        { defID: g(102), value: { guidValue: g(999) } },
      ],
    });
    const { nodes, warnings } = convert([instance]);
    expect(
      cpWarn(warnings).some((w) => w.reason.includes("couldn't be resolved")),
    ).toBe(true);
    // The unresolved value is dropped, not stored as a dangling guid.
    expect(byName(nodes, 'Use').components.componentProperties).toBeUndefined();
  });

  it('warns when an instance fills a slot, whose content is not imported', () => {
    const instance = treeNode('INSTANCE', 'Use', {
      guid: g(200),
      componentPropAssignments: [
        { defID: g(103), varValue: { dataType: 'SLOT_CONTENT_ID' } },
      ],
    });
    const { nodes, warnings } = convert([instance]);
    const use = byName(nodes, 'Use');
    expect(cpWarn(warnings)).toEqual([
      expect.objectContaining({
        nodeId: use.id,
        reason: 'A slot override in "Use" was dropped',
      }),
    ]);
    expect(use.components.componentProperties).toBeUndefined();
  });

  it('does not warn for a clean component set with no typed properties', () => {
    const set = treeNode('COMPONENT_SET', 'Clean', { guid: g(10) }, [
      treeNode('COMPONENT', 'Size=Small', { guid: g(1) }),
    ]);
    expect(cpWarn(convert([set]).warnings)).toEqual([]);
  });
});

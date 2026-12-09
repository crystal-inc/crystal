import { describe, expect, it } from 'vitest';
import {
  CAPABILITIES,
  supportFor,
  type CapabilityDescriptor,
  type NonOperationProbe,
  type RuntimeRouteProbe,
} from '../../src/capabilities/descriptor';
import { HOST_IDS, type HostId } from '../../src/host';
import { analyzeSource } from '../../src/cli/analyze';
import { nodeId, type Operation } from '../../src/ir/operation';
import {
  numberVariable,
  variableRef,
  variableSetRef,
} from '../../src/variable';
import {
  componentPropertyOp,
  OPERATION_ROUTE_KINDS,
  routeSetOp,
} from '../../src/ir/route';
import { VALIDATED_OPERATION_KINDS, validateOps } from '../../src/ir/validate';
import { createRecorder } from '../../src/frontends/universal/recorder';
import { figmaAdapter } from '../../src/backends/figma/adapter';
import { crystalAdapter } from '../../src/backends/crystal/adapter';
import { penpotAdapter } from '../../src/backends/penpot/adapter';
import { createFakeFigma } from '../backends/figma/_fakeFigma';
import { createFakeCrystal } from '../backends/crystal/_fakeCrystal';
import { createFakePenpot } from '../backends/penpot/_fakePenpot';
import {
  figmaSessionFacade,
  runFigmaPluginRich,
  type FigmaSessionLike,
} from '../../src/frontends/facade/figma/figmaFacade';
import {
  penpotSessionFacade,
  runPenpotPluginRich,
  type PenpotSessionLike,
} from '../../src/frontends/facade/penpot/penpotFacade';
import { makeSideChannelRuntime } from '../frontends/facade/_fakeSideChannelRuntime';
import { stubActionRunner } from '../frontends/facade/_fakeUi';
import { makeFakeSessionBackend, rich } from '../session/_fakeSessionBackend';
import { openPluginSession } from '../../src/frontends/session/openPluginSession';
import type {
  NeutralExportFormat,
  PluginModule,
} from '../../src/frontends/session/types';
import { flexChildLayout, flexLayout } from '../../src/flexLayout';

type AdapterProbe =
  | ReturnType<typeof figmaAdapter>
  | ReturnType<typeof crystalAdapter>
  | ReturnType<typeof penpotAdapter>;

function preflight(adapter: AdapterProbe, op: Operation): void {
  switch (op.kind) {
    case 'create':
      return adapter.assertNodeKind(op.nodeKind);
    case 'place-node':
      return adapter.assertPlacement(op.index);
    case 'group':
      return adapter.assertGroup(op.nodes.length, op.index);
    case 'ungroup':
      return adapter.assertUngroup();
    case 'set-scalar':
      return adapter.assertScalar(op.prop, op.value);
    case 'set-fills':
      return adapter.assertFills(op.value);
    case 'set-strokes':
      return adapter.assertStrokes(op.value);
    case 'set-effects':
      return adapter.assertEffects(op.value);
    case 'set-text':
      return adapter.assertText(op.characters);
    case 'set-image-properties':
      return adapter.assertImageProperties(op.value);
    case 'set-flex-layout':
      return adapter.assertFlexLayout(op.value);
    case 'set-flex-child':
      return adapter.assertFlexChild(op.value);
    case 'create-variable-set':
      return adapter.variables.assertSet(op.name);
    case 'create-variable':
      return adapter.variables.assertVariable(op.name, op.value);
    case 'set-private-plugin-data':
      return adapter.pluginData.assertPrivate(op.key, op.value);
    case 'set-shared-plugin-data':
      return adapter.pluginData.assertShared(op.namespace, op.key, op.value);
    case 'set-corner':
      return adapter.assertCorner(op.value);
    case 'set-constraints':
      return adapter.assertConstraints(op.value);
    case 'set-layout-grids':
      return adapter.assertLayoutGrids(op.value);
    case 'set-component-property':
      return adapter.assertComponentProperty(op.defId, op.value);
    case 'remove':
      return;
    default: {
      const neverOp: never = op;
      return neverOp;
    }
  }
}

async function probeRichRead(
  probe: NonOperationProbe,
  host: HostId,
): Promise<void> {
  const parent = rich({
    id: 'parent',
    kind: 'frame',
    childrenIds: [nodeId('child')],
    renderedBounds: { x: 1, y: 2, width: 30, height: 40 },
  });
  const child = rich({ id: 'child', parentId: nodeId('parent') });
  const text = rich({ id: 'text', kind: 'text', characters: 'Guardian' });
  const { backend } = makeFakeSessionBackend({
    nodes: [parent, child, text],
    selection: ['parent'],
  });

  if (host === 'penpot') {
    await runPenpotPluginRich(backend, (penpot) => {
      switch (probe) {
        case 'read.characters':
          void penpot.currentPage.getShapeById('text')!.characters;
          return;
        case 'read.children':
          void penpot.currentPage.getShapeById('parent')!.children;
          return;
        case 'read.parent':
          void penpot.currentPage.getShapeById('child')!.parent;
          return;
        case 'read.bounds':
          void penpot.currentPage.getShapeById('parent')!.bounds;
          return;
        case 'read.selection':
          void penpot.selection;
          return;
        default:
          throw new Error(`not a rich-read probe: ${probe}`);
      }
    });
    return;
  }

  await runFigmaPluginRich(backend, (figma) => {
    switch (probe) {
      case 'read.characters':
        void figma.getNodeById('text')!.characters;
        return;
      case 'read.children':
        void figma.getNodeById('parent')!.children;
        return;
      case 'read.parent':
        void figma.getNodeById('child')!.parent;
        return;
      case 'read.bounds':
        void figma.getNodeById('parent')!.absoluteBoundingBox;
        return;
      case 'read.selection':
        void figma.currentPage.selection;
        return;
      default:
        throw new Error(`not a rich-read probe: ${probe}`);
    }
  });
}

type RuntimeExportProbe = Extract<
  RuntimeRouteProbe,
  `runtime.export.${string}`
>;

const EXPORT_FORMAT_BY_PROBE = {
  'runtime.export.png': 'png',
  'runtime.export.jpg': 'jpg',
  'runtime.export.svg': 'svg',
  'runtime.export.pdf': 'pdf',
} satisfies Record<RuntimeExportProbe, NeutralExportFormat>;

const FIGMA_EXPORT_FORMAT = {
  png: 'PNG',
  jpg: 'JPG',
  svg: 'SVG',
  pdf: 'PDF',
} satisfies Record<NeutralExportFormat, 'PNG' | 'JPG' | 'SVG' | 'PDF'>;

function isRuntimeExportProbe(
  probe: NonOperationProbe,
): probe is RuntimeExportProbe {
  return probe in EXPORT_FORMAT_BY_PROBE;
}

async function probeExport(
  format: NeutralExportFormat,
  host: HostId,
): Promise<void> {
  const { runtime } = makeSideChannelRuntime();
  const { backend } = makeFakeSessionBackend({
    nodes: [rich({ id: 'node', kind: format === 'pdf' ? 'slice' : 'rect' })],
    selection: ['node'],
  });
  backend.export = runtime.export;
  const plugin: PluginModule =
    host === 'penpot'
      ? {
          main: async (api) => {
            const type = format === 'jpg' ? 'jpeg' : format;
            await (api as PenpotSessionLike).currentPage
              .getShapeById('node')!
              .export({ type });
          },
        }
      : {
          main: async (api) => {
            await (api as FigmaSessionLike)
              .getNodeById('node')!
              .exportAsync({ format: FIGMA_EXPORT_FORMAT[format] });
          },
        };
  const session = await openPluginSession(
    backend,
    host === 'penpot' ? 'penpot' : 'figma',
    plugin,
  );
  session.close();
}

async function probeRuntime(
  probe: NonOperationProbe,
  host: HostId,
): Promise<void> {
  if (isRuntimeExportProbe(probe)) {
    await probeExport(EXPORT_FORMAT_BY_PROBE[probe], host);
    return;
  }

  const { runtime } = makeSideChannelRuntime();
  if (host === 'penpot') {
    const penpot = penpotSessionFacade(runtime, stubActionRunner());
    switch (probe) {
      case 'runtime.events':
        penpot.on('selectionchange', () => {});
        return;
      case 'runtime.ui':
        penpot.ui.open('Guardian', 'https://example.test');
        return;
      case 'runtime.notify':
        penpot.notify('Guardian');
        return;
      case 'runtime.viewport':
        penpot.viewport.scrollAndZoomIntoView([]);
        return;
      case 'runtime.image':
        await penpot.uploadMediaData('guardian', new Uint8Array(), 'image/png');
        return;
      case 'runtime.storage':
        await (
          penpot as unknown as {
            clientStorage: { getAsync(key: string): Promise<unknown> };
          }
        ).clientStorage.getAsync('guardian');
        return;
      case 'runtime.fonts':
        await penpot.fonts.all();
        return;
      default:
        throw new Error(`not a runtime probe: ${probe}`);
    }
  }

  const figma = figmaSessionFacade(runtime, stubActionRunner());
  switch (probe) {
    case 'runtime.events':
      figma.on('selectionchange', () => {});
      return;
    case 'runtime.ui':
      figma.showUI('<html></html>');
      return;
    case 'runtime.notify':
      figma.notify('Guardian');
      return;
    case 'runtime.viewport':
      figma.viewport.scrollAndZoomIntoView([]);
      return;
    case 'runtime.image':
      await figma.createImage(new Uint8Array());
      return;
    case 'runtime.storage':
      await figma.clientStorage.getAsync('guardian');
      return;
    case 'runtime.fonts':
      await figma.listAvailableFontsAsync();
      return;
    default:
      throw new Error(`not a runtime probe: ${probe}`);
  }
}

interface NonOperationProbeContract {
  execute(host: HostId): Promise<void>;
  source(host: HostId): string;
}

function probeContract(
  probe: NonOperationProbe,
  execute: (probe: NonOperationProbe, host: HostId) => Promise<void>,
  figmaSource: string,
  penpotSource: string = figmaSource,
): NonOperationProbeContract {
  return {
    execute: (host) => execute(probe, host),
    source: (host) => (host === 'penpot' ? penpotSource : figmaSource),
  };
}

const NON_OPERATION_PROBES = {
  'read.characters': probeContract(
    'read.characters',
    probeRichRead,
    `figma.getNodeById('text')!.characters`,
    `penpot.currentPage.getShapeById('text')!.characters`,
  ),
  'read.children': probeContract(
    'read.children',
    probeRichRead,
    `figma.getNodeById('parent')!.children`,
    `penpot.currentPage.getShapeById('parent')!.children`,
  ),
  'read.parent': probeContract(
    'read.parent',
    probeRichRead,
    `figma.getNodeById('child')!.parent`,
    `penpot.currentPage.getShapeById('child')!.parent`,
  ),
  'read.bounds': probeContract(
    'read.bounds',
    probeRichRead,
    `figma.getNodeById('parent')!.absoluteBoundingBox`,
    `penpot.currentPage.getShapeById('parent')!.bounds`,
  ),
  'read.selection': probeContract(
    'read.selection',
    probeRichRead,
    `figma.currentPage.selection`,
    `penpot.selection`,
  ),
  'runtime.events': probeContract(
    'runtime.events',
    probeRuntime,
    `figma.on('selectionchange', () => {})`,
    `penpot.on('selectionchange', () => {})`,
  ),
  'runtime.ui': probeContract(
    'runtime.ui',
    probeRuntime,
    `figma.showUI('<html></html>')`,
    `penpot.ui.open('Guardian', 'https://example.test')`,
  ),
  'runtime.notify': probeContract(
    'runtime.notify',
    probeRuntime,
    `figma.notify('Guardian')`,
    `penpot.notify('Guardian')`,
  ),
  'runtime.viewport': probeContract(
    'runtime.viewport',
    probeRuntime,
    `figma.viewport.scrollAndZoomIntoView([])`,
    `penpot.viewport.scrollAndZoomIntoView([])`,
  ),
  'runtime.image': probeContract(
    'runtime.image',
    probeRuntime,
    `figma.createImage(new Uint8Array())`,
    `penpot.uploadMediaData('guardian', new Uint8Array(), 'image/png')`,
  ),
  'runtime.storage': probeContract(
    'runtime.storage',
    probeRuntime,
    `figma.clientStorage.getAsync('guardian')`,
  ),
  'runtime.fonts': probeContract(
    'runtime.fonts',
    probeRuntime,
    `figma.listAvailableFontsAsync()`,
    `penpot.fonts.all()`,
  ),
  'runtime.export.png': probeContract(
    'runtime.export.png',
    probeRuntime,
    `figma.getNodeById('node')!.exportAsync({ format: 'PNG' })`,
    `penpot.currentPage.getShapeById('node')!.export({ type: 'png' })`,
  ),
  'runtime.export.jpg': probeContract(
    'runtime.export.jpg',
    probeRuntime,
    `figma.getNodeById('node')!.exportAsync({ format: 'JPG' })`,
    `penpot.currentPage.getShapeById('node')!.export({ type: 'jpeg' })`,
  ),
  'runtime.export.svg': probeContract(
    'runtime.export.svg',
    probeRuntime,
    `figma.getNodeById('node')!.exportAsync({ format: 'SVG' })`,
    `penpot.currentPage.getShapeById('node')!.export({ type: 'svg' })`,
  ),
  'runtime.export.pdf': probeContract(
    'runtime.export.pdf',
    probeRuntime,
    `figma.getNodeById('node')!.exportAsync({ format: 'PDF' })`,
    `penpot.currentPage.getShapeById('node')!.export({ type: 'pdf' })`,
  ),
} satisfies Record<NonOperationProbe, NonOperationProbeContract>;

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

type AuditedRoute = 'operation' | 'read' | 'runtime' | 'unavailable';
function honestyFailures(entries: readonly CapabilityDescriptor[]): string[] {
  const failures: string[] = [];

  for (const descriptor of entries) {
    const route = Reflect.get(descriptor, 'route') as AuditedRoute | undefined;
    const advertised = HOST_IDS.filter(
      (host) => descriptor.hosts[host] !== 'unavailable',
    );

    if (route === undefined) {
      for (const host of advertised) {
        failures.push(
          `${descriptor.method}.${host}: advertised ${descriptor.hosts[host]} without an explicit route`,
        );
      }
      continue;
    }

    if (route === 'operation') {
      if (descriptor.op === null)
        failures.push(`${descriptor.method}: operation route has op:null`);
      if (descriptor.syntax === undefined)
        failures.push(
          `${descriptor.method}: operation route has no analyzer syntax`,
        );
      continue;
    }

    if (route === 'unavailable') {
      for (const host of advertised) {
        failures.push(
          `${descriptor.method}.${host}: unavailable route is advertised ${descriptor.hosts[host]}`,
        );
      }
      if (descriptor.op !== null)
        failures.push(
          `${descriptor.method}: unavailable route carries op:${descriptor.op}`,
        );
      continue;
    }

    if (descriptor.op !== null)
      failures.push(
        `${descriptor.method}: ${route} route carries write op:${descriptor.op}`,
      );
  }

  return failures.sort();
}

describe('capability descriptor honesty guardian', () => {
  it('requires every advertised cell to name its complete route and every other cell to be explicitly unavailable', () => {
    expect(honestyFailures(CAPABILITIES)).toEqual([]);
  });

  it('keeps intentionally deferred writes unavailable until their planned phase', () => {
    const deferredWrites = ['node.booleanOp'];

    for (const method of deferredWrites) {
      const descriptor = CAPABILITIES.find(
        (candidate) => candidate.method === method,
      );
      expect(descriptor, `missing descriptor for ${method}`).toBeDefined();
      for (const host of HOST_IDS) {
        expect(descriptor?.hosts[host], `${method}.${host}`).toBe(
          'unavailable',
        );
        expect(
          supportFor(method, host),
          `${method}.${host}: support lookup`,
        ).toBe('unavailable');
      }
    }
  });

  it('proves each operation descriptor reaches neutral routing, validation, staging syntax, and the analyzer', () => {
    for (const method of LANDED_OPERATION_METHODS) {
      const descriptor = CAPABILITIES.find(
        (candidate) => candidate.method === method,
      );
      expect(descriptor?.route, `${method}: public neutral route`).toBe(
        'operation',
      );
      expect(
        Object.keys(descriptor?.hosts ?? {}).sort(),
        `${method}: host keys`,
      ).toEqual(['crystal', 'figma', 'penpot']);
    }

    const ref = nodeId('guardian-node');
    const adapters: Record<HostId, AdapterProbe> = {
      figma: figmaAdapter(createFakeFigma().figma),
      crystal: crystalAdapter(createFakeCrystal().surface),
      penpot: penpotAdapter(createFakePenpot().penpot, 'plugin.test'),
    };
    const scalarValue = (field: string): number | string | boolean => {
      if (['visible', 'locked', 'clipContent'].includes(field)) return true;
      if (['name', 'blendMode'].includes(field))
        return field === 'name' ? 'Guardian' : 'normal';
      return 1;
    };
    const valueFor = (
      kind: CapabilityDescriptor['op'],
      field: string,
    ): unknown => {
      switch (kind) {
        case 'set-scalar':
          return scalarValue(field);
        case 'set-fills':
        case 'set-strokes':
        case 'set-effects':
        case 'set-layout-grids':
          return [];
        case 'set-text':
          return 'Guardian';
        case 'set-image-properties':
          return { fit: 'cover' };
        case 'set-flex-layout':
          return flexLayout();
        case 'set-flex-child':
          return flexChildLayout();
        case 'create-variable-set':
        case 'create-variable':
          return undefined;
        case 'set-private-plugin-data':
        case 'set-shared-plugin-data':
          return undefined;
        case 'set-corner':
          return 0;
        case 'set-constraints':
          return { horizontal: 'min', vertical: 'min' };
        case 'create':
        case 'place-node':
        case 'group':
        case 'ungroup':
        case 'set-component-property':
          return undefined;
        case 'remove':
          return undefined;
        case null:
          return undefined;
      }
    };

    for (const descriptor of CAPABILITIES) {
      if (descriptor.route !== 'operation') continue;

      expect(
        VALIDATED_OPERATION_KINDS[descriptor.op],
        `${descriptor.method}: validator`,
      ).toBe(true);
      expect(
        OPERATION_ROUTE_KINDS[descriptor.op],
        `${descriptor.method}: public route`,
      ).not.toBe('internal');

      let op: Operation;
      if (descriptor.op === 'create') {
        op = { kind: 'create', ref, nodeKind: 'rect', config: {} };
      } else if (descriptor.op === 'place-node') {
        op = { kind: 'place-node', ref, parent: null };
      } else if (descriptor.op === 'group') {
        op = {
          kind: 'group',
          ref,
          nodes: [nodeId('guardian-child')],
          parent: null,
        };
      } else if (descriptor.op === 'ungroup') {
        op = { kind: 'ungroup', ref };
      } else if (descriptor.op === 'remove') {
        op = { kind: 'remove', ref };
      } else if (descriptor.op === 'set-component-property') {
        op = componentPropertyOp(ref, 'guardian-prop', 'guardian-value');
      } else if (descriptor.op === 'set-image-properties') {
        op = { kind: 'set-image-properties', ref, value: { fit: 'cover' } };
      } else if (descriptor.op === 'set-flex-layout') {
        op = { kind: 'set-flex-layout', ref, value: flexLayout() };
      } else if (descriptor.op === 'set-flex-child') {
        op = {
          kind: 'set-flex-child',
          ref,
          parent: nodeId('guardian-parent'),
          value: flexChildLayout(),
        };
      } else if (descriptor.op === 'create-variable-set') {
        op = {
          kind: 'create-variable-set',
          ref: variableSetRef('guardian-set'),
          name: 'Guardian',
        };
      } else if (descriptor.op === 'create-variable') {
        op = {
          kind: 'create-variable',
          ref: variableRef('guardian-variable'),
          set: variableSetRef('guardian-set'),
          name: 'guardian.value',
          value: numberVariable(1),
        };
      } else if (descriptor.op === 'set-private-plugin-data') {
        op = {
          kind: 'set-private-plugin-data',
          ref,
          key: 'state',
          value: 'private',
        };
      } else if (descriptor.op === 'set-shared-plugin-data') {
        op = {
          kind: 'set-shared-plugin-data',
          ref,
          namespace: 'com.example',
          key: 'state',
          value: 'shared',
        };
      } else {
        const owner =
          descriptor.configField === null
            ? CAPABILITIES.find(
                (candidate) =>
                  candidate.route === 'operation' &&
                  candidate.op === descriptor.op &&
                  candidate.configField !== null,
              )
            : descriptor;
        expect(
          owner?.configField,
          `${descriptor.method}: recorder/config route`,
        ).not.toBeNull();
        const field = owner!.configField!;
        op = routeSetOp(field, ref, valueFor(descriptor.op, field));
      }
      expect(op.kind, `${descriptor.method}: neutral op`).toBe(descriptor.op);
      const validationOps: Operation[] =
        op.kind === 'create-variable'
          ? [{ kind: 'create-variable-set', ref: op.set, name: 'Guardian' }, op]
          : [op];
      expect(
        () => validateOps(validationOps),
        `${descriptor.method}: validator accepts routed fixture`,
      ).not.toThrow();

      const recorder = createRecorder(new Map(), [], () => ref);
      const staged = recorder.tx.createRectangle();
      if (
        descriptor.op === 'create-variable-set' ||
        descriptor.op === 'create-variable'
      ) {
        const set = recorder.tx.createVariableSet('Guardian');
        if (descriptor.op === 'create-variable')
          recorder.tx.createVariable(set, 'guardian.value', numberVariable(1));
      } else if (descriptor.op === 'set-private-plugin-data') {
        staged.setPrivatePluginData('state', 'private');
      } else if (descriptor.op === 'set-shared-plugin-data') {
        staged.setSharedPluginData('com.example', 'state', 'shared');
      } else if (descriptor.op === 'set-component-property') {
        staged.setComponentProperty('guardian-prop', 'guardian-value');
      } else if (descriptor.op === 'set-image-properties') {
        recorder.tx.setImageProperties(staged, { fit: 'cover' });
      } else if (descriptor.op === 'set-flex-layout') {
        recorder.tx.setFlexLayout(recorder.tx.createFrame(), flexLayout());
      } else if (descriptor.op === 'set-flex-child') {
        recorder.tx.setFlexChild(
          staged,
          recorder.tx.createFrame(),
          flexChildLayout(),
        );
      } else if (descriptor.op === 'place-node') {
        recorder.tx.placeNode(staged, null);
      } else if (descriptor.op === 'group') {
        recorder.tx.group([staged]);
      } else if (descriptor.op === 'ungroup') {
        recorder.tx.ungroup(recorder.tx.group([staged]));
      } else if (descriptor.op === 'remove') {
        staged.remove();
      } else if (descriptor.op !== 'create') {
        const owner =
          descriptor.configField === null
            ? CAPABILITIES.find(
                (candidate) =>
                  candidate.route === 'operation' &&
                  candidate.op === descriptor.op &&
                  candidate.configField !== null,
              )
            : descriptor;
        const field = owner!.configField!;
        expect(
          Reflect.set(staged, field, valueFor(descriptor.op, field)),
          `${descriptor.method}: staged facade write`,
        ).toBe(true);
      }
      expect(
        recorder.drain().some((candidate) => candidate.kind === descriptor.op),
        `${descriptor.method}: recorder staging`,
      ).toBe(true);

      for (const host of HOST_IDS) {
        if (descriptor.hosts[host] === 'unavailable') continue;
        expect(
          () => preflight(adapters[host], op),
          `${descriptor.method}.${host}: functional adapter preflight`,
        ).not.toThrow();
      }

      const snippets = [
        ...(descriptor.syntax.calls ?? []).map((name) => `api.${name}();`),
        ...(descriptor.syntax.writes ?? []).map(
          (name) => `node.${name} = undefined;`,
        ),
        ...(descriptor.syntax.config ?? []).map(
          (name) => `tx.createRectangle({ ${name}: undefined });`,
        ),
      ];
      expect(
        snippets.length,
        `${descriptor.method}: analyzer spelling`,
      ).toBeGreaterThan(0);
      expect(
        analyzeSource(snippets.join('\n')).methods,
        `${descriptor.method}: analyzer path`,
      ).toContain(descriptor.method);
    }
  });

  it('executes the canonical facade probe for every advertised read and runtime cell', async () => {
    for (const descriptor of CAPABILITIES) {
      if (descriptor.route !== 'read' && descriptor.route !== 'runtime')
        continue;

      const probe = Reflect.get(descriptor, 'probe') as
        | NonOperationProbe
        | undefined;
      expect(
        probe,
        `${descriptor.method}: canonical non-operation probe`,
      ).toBeDefined();
      if (!probe) continue;

      for (const host of HOST_IDS) {
        if (descriptor.hosts[host] === 'unavailable') continue;
        const contract = NON_OPERATION_PROBES[probe];
        expect(
          analyzeSource(contract.source(host)).methods,
          `${descriptor.method}.${host}: exact facade source reaches analyzer`,
        ).toContain(descriptor.method);
        await expect(
          contract.execute(host),
          `${descriptor.method}.${host}: facade/host probe`,
        ).resolves.toBeUndefined();
      }
    }
  });

  it('does not retain stale Pixi, pre-group, or pre-render-core claims', () => {
    const stale = CAPABILITIES.flatMap((descriptor) => {
      const note = descriptor.note ?? '';
      return /pixi|no group primitive|pre-render-core|render-core (?:missing|not ready)/i.test(
        note,
      )
        ? [`${descriptor.method}: ${note}`]
        : [];
    });

    expect(stale).toEqual([]);
  });
});

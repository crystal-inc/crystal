import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createHeadlessDocument } from '@repo/engine/headless';
import { createNode } from '@repo/engine/nodes';

type HeadlessDocument = ReturnType<typeof createHeadlessDocument>;
type DisposedOperation = readonly [name: string, invoke: (document: HeadlessDocument) => unknown];

const DISPOSED_ERROR = /headless document.*disposed/i;

const GRAPH_STATEFUL_OPERATIONS: readonly DisposedOperation[] = [
  ['destroy', ({ graph }) => graph.destroy()],
  ['setHooks', ({ graph }) => graph.setHooks({})],
  ['getRecentChangedNodeIds', ({ graph }) => graph.getRecentChangedNodeIds()],
  ['getRecentTouchedComponents', ({ graph }) => graph.getRecentTouchedComponents()],
  ['batchUpdate', ({ graph }) => graph.batchUpdate(() => {})],
  ['addNode', ({ graph }) => graph.addNode(null as never)],
  ['removeNode', ({ graph }) => graph.removeNode('missing')],
  ['removeNodeOnly', ({ graph }) => graph.removeNodeOnly('missing')],
  ['moveNode', ({ graph }) => graph.moveNode('missing', null)],
  ['reorderChildren', ({ graph }) => graph.reorderChildren('missing', [])],
  ['updateNode', ({ graph }) => graph.updateNode('missing', {})],
  ['updateComponent', ({ graph }) => graph.updateComponent('missing', 'transform', {})],
  ['removeComponent', ({ graph }) => graph.removeComponent('missing', 'fills')],
  ['updateCollectionItem', ({ graph }) => graph.updateCollectionItem('missing', 'fills', 0, {})],
  ['clearCollectionItemField', ({ graph }) =>
    graph.clearCollectionItemField('missing', 'fills', 0, 'opacity')],
  ['insertCollectionItem', ({ graph }) =>
    graph.insertCollectionItem('missing', 'fills', null as never)],
  ['removeCollectionItem', ({ graph }) => graph.removeCollectionItem('missing', 'fills', 0)],
  ['subscribeNode', ({ graph }) => graph.subscribeNode('missing', () => {})],
  ['subscribeChildren', ({ graph }) => graph.subscribeChildren(null, () => {})],
  ['subscribeStructure', ({ graph }) => graph.subscribeStructure(() => {})],
  ['subscribeAll', ({ graph }) => graph.subscribeAll(() => {})],
];

const VARIABLE_STATEFUL_OPERATIONS: readonly DisposedOperation[] = [
  ['destroy', ({ variables }) => variables.destroy()],
  ['subscribe', ({ variables }) => variables.subscribe(() => {})],
  ['addSet', ({ variables }) => variables.addSet(null as never)],
  ['updateSet', ({ variables }) => variables.updateSet('missing', {})],
  ['removeSet', ({ variables }) => variables.removeSet('missing')],
  ['reorderSets', ({ variables }) => variables.reorderSets([])],
  ['setSetStatus', ({ variables }) => variables.setSetStatus('missing', 'enabled')],
  ['setVariable', ({ variables }) => variables.setVariable('missing', '', null as never)],
  ['removeVariable', ({ variables }) => variables.removeVariable('missing', '')],
  ['renameVariable', ({ variables }) => variables.renameVariable('missing', '', '')],
  ['addVariableMode', ({ variables }) => variables.addVariableMode(null as never)],
  ['updateVariableMode', ({ variables }) => variables.updateVariableMode('missing', {})],
  ['removeVariableMode', ({ variables }) => variables.removeVariableMode('missing')],
  ['addVariableCollection', ({ variables }) => variables.addVariableCollection(null as never)],
  ['updateVariableCollection', ({ variables }) =>
    variables.updateVariableCollection('missing', {})],
  ['removeVariableCollection', ({ variables }) => variables.removeVariableCollection('missing')],
  ['setActiveVariableMode', ({ variables }) =>
    variables.setActiveVariableMode('missing', 'missing')],
  ['clearActiveVariableMode', ({ variables }) => variables.clearActiveVariableMode('missing')],
  ['clearAllActiveVariableModes', ({ variables }) => variables.clearAllActiveVariableModes()],
  ['applySetStatusesFromActiveModes', ({ variables }) =>
    variables.applySetStatusesFromActiveModes()],
  ['setBaseFontSize', ({ variables }) => variables.setBaseFontSize(Number.NaN)],
];

describe('createHeadlessDocument', () => {
  it('creates an empty live graph and variable store', () => {
    const document = createHeadlessDocument();

    expect(document.disposed).toBe(false);
    expect(document.graph.getAllNodes()).toHaveLength(0);
    expect(document.variables.getSets()).toHaveLength(0);

    document.dispose();
  });

  it('shares one Y.Doc between graph and variables', () => {
    const document = createHeadlessDocument();
    const listener = vi.fn();
    document.variables.subscribe(listener);

    document.graph.batchUpdate(() => {
      document.variables.addSet({ id: 'set', name: 'Set', variables: {} });
      expect(listener).not.toHaveBeenCalled();
    });

    expect(listener).toHaveBeenCalledOnce();
    document.dispose();
  });

  it('uses a neutral headless transaction origin for graph and variable writes', () => {
    const origins: unknown[] = [];
    const originalTransact = Y.Doc.prototype.transact;
    const transactSpy = vi
      .spyOn(Y.Doc.prototype, 'transact')
      .mockImplementation(function (this: Y.Doc, fn, origin) {
        origins.push(origin);
        return originalTransact.call(this, fn, origin);
      });
    const document = createHeadlessDocument();

    try {
      document.graph.addNode({ ...createNode('rect'), id: 'rect' });
      expect(origins.length).toBeGreaterThan(0);
      expect(origins).toEqual(origins.map(() => ({ kind: 'headless' })));

      origins.length = 0;
      document.variables.addSet({ id: 'set', name: 'Set', variables: {} });
      expect(origins.length).toBeGreaterThan(0);
      expect(origins).toEqual(origins.map(() => ({ kind: 'headless' })));
    } finally {
      document.dispose();
      transactSpy.mockRestore();
    }
  });

  it('disposes idempotently', () => {
    const document = createHeadlessDocument();

    document.dispose();
    expect(document.disposed).toBe(true);
    expect(() => document.dispose()).not.toThrow();
  });

  it.each(GRAPH_STATEFUL_OPERATIONS)('rejects graph.%s after disposal', (_name, invoke) => {
    const document = createHeadlessDocument();
    document.dispose();

    expect(() => invoke(document)).toThrow(DISPOSED_ERROR);
  });

  it.each(VARIABLE_STATEFUL_OPERATIONS)(
    'rejects variables.%s after disposal',
    (_name, invoke) => {
      const document = createHeadlessDocument();
      document.dispose();

      expect(() => invoke(document)).toThrow(DISPOSED_ERROR);
    },
  );

  it('rejects observer unsubscription after disposal', () => {
    const document = createHeadlessDocument();
    const unsubscribeGraph = document.graph.subscribeAll(() => {});
    const unsubscribeVariables = document.variables.subscribe(() => {});
    document.dispose();

    expect(unsubscribeGraph).toThrow(DISPOSED_ERROR);
    expect(unsubscribeVariables).toThrow(DISPOSED_ERROR);
  });

  it('keeps adapter destruction owned by HeadlessDocument', () => {
    const document = createHeadlessDocument();

    expect(() => document.graph.destroy()).toThrow(/owned by HeadlessDocument.*dispose/i);
    expect(() => document.variables.destroy()).toThrow(/owned by HeadlessDocument.*dispose/i);

    expect(document.disposed).toBe(false);
    document.graph.addNode({ ...createNode('rect'), id: 'still-live' });
    expect(document.graph.getNode('still-live')).toBeDefined();
    document.dispose();
  });
});

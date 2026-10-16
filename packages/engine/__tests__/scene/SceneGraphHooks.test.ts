import { expect, it, vi } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import { createNode } from '../../src/nodes/factory';
import type { NodeComponents } from '../../src/nodes/types';
import {
  SceneGraph,
  readNativeHookPublication,
  readPublishedNativeRevision,
} from '../../src/scene/SceneGraph';
import type { NodeLifecycleHooks } from '../../src/scene/NodeLifecycleHooks';
import { APPEARANCE_OPACITY, TRANSFORM_X } from '../../src/scene/keys';

it('grants native hook reads only inside the completed node-hook body', () => {
  const doc = new Y.Doc();
  const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {});
  const outside: (number | undefined)[] = [];
  const inside: {
    version: number | undefined;
    hasLastNode: boolean;
    regularRead: ReturnType<typeof readPublishedNativeRevision>;
  }[] = [];
  graph.setHooks({
    withBatch(publish) {
      outside.push(readNativeHookPublication(graph));
      publish();
      outside.push(readNativeHookPublication(graph));
    },
    onNodeAdded() {
      inside.push({
        version: readNativeHookPublication(graph),
        hasLastNode: graph.getNode('last') !== undefined,
        regularRead: readPublishedNativeRevision(graph),
      });
    },
  });
  graph.subscribeAll(() => outside.push(readNativeHookPublication(graph)));
  try {
    expect(readNativeHookPublication(graph)).toBeUndefined();
    graph.batchUpdate(() => {
      graph.addNode({ ...createNode('rect'), id: 'first' });
      graph.addNode({ ...createNode('rect'), id: 'last' });
    });
    expect(inside).toEqual(
      Array.from({ length: 2 }, () => ({
        version: graph.getVersion(),
        hasLastNode: true,
        regularRead: null,
      })),
    );
    expect(outside).toEqual([undefined, undefined, undefined]);
    expect(readNativeHookPublication(graph)).toBeUndefined();
    expect(readPublishedNativeRevision(graph)?.complete).toBe(true);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('declines a replaced hook capability without invoking its getter and releases after a failing hook', () => {
  const doc = new Y.Doc();
  const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {});
  const original = Object.getOwnPropertyDescriptor(
    SceneGraph,
    'readNativeHookPublication',
  )!;
  let lookups = 0;
  const declined: (number | undefined)[] = [];
  const afterHook: (number | undefined)[] = [];
  const nextHook: (number | undefined)[] = [];
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  graph.setHooks({
    onNodeAdded() {
      Object.defineProperty(SceneGraph, 'readNativeHookPublication', {
        configurable: true,
        get() {
          lookups++;
          throw new Error('replaced capability');
        },
      });
      try {
        declined.push(readNativeHookPublication(graph));
      } finally {
        Object.defineProperty(
          SceneGraph,
          'readNativeHookPublication',
          original,
        );
      }
      throw new Error('failed hook');
    },
  });
  graph.subscribeAll(() => afterHook.push(readNativeHookPublication(graph)));
  try {
    graph.addNode({ ...createNode('rect'), id: 'first' });
    expect(lookups).toBe(0);
    expect(declined).toEqual([undefined]);
    expect(afterHook).toEqual([undefined]);
    expect(error).toHaveBeenCalledTimes(1);
    expect(readNativeHookPublication(graph)).toBeUndefined();
    graph.setHooks({
      onNodeAdded: () => nextHook.push(readNativeHookPublication(graph)),
    });
    graph.addNode({ ...createNode('rect'), id: 'second' });
    expect(nextHook).toEqual([graph.getVersion()]);
    expect(afterHook).toEqual([undefined, undefined]);
    expect(readNativeHookPublication(graph)).toBeUndefined();
  } finally {
    Object.defineProperty(SceneGraph, 'readNativeHookPublication', original);
    error.mockRestore();
    graph.destroy();
    doc.destroy();
  }
});

it('preserves fresh hook lookup, receiver, failure isolation and subscriber publication', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.constantFrom('ok', 'missing', 'lookup-error', 'callback-error'),
        { minLength: 6, maxLength: 6 },
      ),
      (plan) => {
        const doc = new Y.Doc();
        const nodes = doc.getMap<Y.Map<unknown>>('nodes');
        const graph = new SceneGraph(doc, nodes, Symbol('hooks-test'));
        const failure = new Error('component hook failure');
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
          for (let i = 0; i < 3; i++)
            graph.addNode({ ...createNode('rect'), id: String(i) });
          const calls: {
            id: string;
            key: keyof NodeComponents;
            receiver: boolean;
          }[] = [];
          let lookups = 0;
          const hooks: NodeLifecycleHooks = {
            get onComponentChanged() {
              const action = plan[lookups++];
              if (action === 'lookup-error') throw failure;
              if (action === 'missing') return undefined;
              return function (
                this: NodeLifecycleHooks,
                id: string,
                key: keyof NodeComponents,
              ) {
                calls.push({ id, key, receiver: this === hooks });
                if (action === 'callback-error') throw failure;
              };
            },
          };
          graph.setHooks(hooks);
          const publications: string[][] = [];
          graph.subscribeAll((ids) => publications.push([...ids]));
          doc.transact(() => {
            for (let i = 0; i < 3; i++) {
              const node = nodes.get(String(i))!;
              node.set(TRANSFORM_X, i + 1);
              node.set(APPEARANCE_OPACITY, 0.5);
            }
          });
          const expectedCalls: typeof calls = [];
          const expectedErrors: [string, Error][] = [];
          for (let j = 0; j < plan.length; j++) {
            const id = String(Math.floor(j / 2));
            const key = j % 2 === 0 ? 'transform' : 'appearance';
            if (plan[j] !== 'lookup-error' && plan[j] !== 'missing')
              expectedCalls.push({ id, key, receiver: true });
            if (plan[j] === 'lookup-error' || plan[j] === 'callback-error')
              expectedErrors.push([
                `[SceneGraph] onComponentChanged hook failed for ${id}.${key}`,
                failure,
              ]);
          }
          expect(lookups).toBe(6);
          expect(calls).toEqual(expectedCalls);
          expect(errors.mock.calls).toEqual(expectedErrors);
          expect(publications).toEqual([['0', '1', '2']]);
          for (let i = 0; i < 3; i++) {
            expect(graph.getNode(String(i))?.components.transform.x).toBe(
              i + 1,
            );
            expect(
              graph.getNode(String(i))?.components.appearance.opacity,
            ).toBe(0.5);
          }
        } finally {
          errors.mockRestore();
          graph.destroy();
          doc.destroy();
        }
      },
    ),
    { seed: 20261005, numRuns: 300 },
  );
});

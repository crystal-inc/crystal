import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  parseHostToTwinMessage,
  parseTwinToHostMessage,
} from '../../../../src/html-export/twin/bridgeMessages';
import { parseResponsiveDocument } from '../../../../src/html-export/twin/parseResponsiveDocument';
import { serializeTwin } from '../../../../src/html-export/twin/serializeTwin';
import { createBehaviorEntry } from '../../../../src/nodes/behavior';
import { createNode } from '../../../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../../../src/testing';
import { anyData, twinToHostMessage } from './_arbitraries';

describe('parseTwinToHostMessage invariants', () => {
  it.prop([anyData])('never throws', (data) => {
    parseTwinToHostMessage(data);
  });

  it.prop([twinToHostMessage])('round-trips every valid message', (m) => {
    expect(parseTwinToHostMessage(structuredClone(m))).toEqual(m);
  });

  it.prop([anyData])(
    'anything it accepts is accepted again unchanged',
    (data) => {
      const parsed = parseTwinToHostMessage(data);
      if (parsed !== null)
        expect(parseTwinToHostMessage(parsed)).toEqual(parsed);
    },
  );
});

describe('parseHostToTwinMessage invariants', () => {
  it.prop([anyData])('never throws', (data) => {
    parseHostToTwinMessage(data);
    parseHostToTwinMessage({ type: 'crystal:patch', patch: data });
    parseHostToTwinMessage({
      type: 'crystal:viewport',
      width: data,
      height: 1,
    });
  });

  it.prop([anyData])('parseResponsiveDocument never throws', (data) => {
    parseResponsiveDocument(data);
  });

  it.prop([fc.array(fc.boolean(), { maxLength: 4 })])(
    'round-trips a real serialized patch through structuredClone',
    (flags) => {
      const graph = createStandaloneSceneGraph();
      const root = createNode('frame');
      graph.addNode(root);
      flags.forEach((enabled, index) =>
        graph.addNode(
          createNode('rect', {
            behavior: {
              entries: [
                createBehaviorEntry({
                  kind: 'load',
                  enabled,
                  js: `x(${index})`,
                }),
              ],
            },
          }),
          root.id,
        ),
      );
      const result = serializeTwin(graph, root.id, {});
      if (!result.ok) throw new Error(result.error.kind);
      const message = { type: 'crystal:patch' as const, patch: result.patch };
      expect(parseHostToTwinMessage(structuredClone(message))).toEqual(message);
    },
  );
});

import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { canonicalJsonStringify, hashCanonicalJsonValue } from '@repo/shared';

export function decisionSceneFixture(binding: {
  runId: string;
  candidateId: string;
  candidateHash: string;
}) {
  const graph = createStandaloneSceneGraph();
  const rectangle = createTestNode('rect');
  rectangle.id = 'rectangle-1';
  rectangle.name = 'Requested rectangle';
  rectangle.components.transform.x = 147;
  graph.addNode(rectangle);
  const scene = {
    schemaVersion: 1 as const,
    ...binding,
    snapshot: encodeNativeSceneSnapshot(graph, graph.getRootIds()),
    resources: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [],
      tokenSetOrder: [],
      tokenSetStatuses: {},
      themes: [],
      themeGroups: [],
      activeThemes: [],
    }),
  };
  graph.destroy();
  const body = canonicalJsonStringify(scene),
    ref = {
      artifactId: 'decision-scene',
      artifactHash: hashCanonicalJsonValue(scene),
      schemaId: 'design-agent.decision-scene.v1' as const,
    };
  const response = {
    schemaVersion: 1 as const,
    ...ref,
    mediaType: 'application/json',
    byteLength: new TextEncoder().encode(body).byteLength,
    body: Buffer.from(body).toString('base64'),
  };
  return { scene, ref, response };
}

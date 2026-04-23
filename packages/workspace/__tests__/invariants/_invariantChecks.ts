/**
 * Reusable invariant assertions for SceneGraph tests. Each helper checks a
 * family of invariants declared in the test plan (I-H*, I-C*, I-I*, I-O*).
 * Helpers throw with a descriptive `AssertionError`-like message on the first
 * violation — designed for use both inside `fc.property` callbacks (where
 * throwing counts as "property failed" and triggers shrinking) and inside
 * regular `it(...)` assertions.
 */
import { expect } from 'vitest';
import type { SceneGraph } from '../../src/scene/SceneGraph';

/** I-H1..I-H5 + I-C1 + I-I1 + I-I2. Holds at every quiescent state. */
export function assertHierarchyInvariants(graph: SceneGraph): void {
  const all = graph.getAllNodes();

  // I-I1 + I-I2: map keys match node ids, no duplicate ids.
  for (const [key, node] of all) {
    expect(node.id, `I-I2: Map key '${key}' doesn't match node.id '${node.id}'`).toBe(key);
  }

  // I-C1: every node has transform + appearance.
  for (const node of all.values()) {
    expect(
      node.components.transform,
      `I-C1: node '${node.id}' missing transform component`,
    ).toBeDefined();
    expect(
      node.components.appearance,
      `I-C1: node '${node.id}' missing appearance component`,
    ).toBeDefined();
  }

  // I-H1: every node.parentId either null or resolves to an existing node.
  for (const node of all.values()) {
    if (node.parentId !== null) {
      expect(
        all.has(node.parentId),
        `I-H1: node '${node.id}' has dangling parentId '${node.parentId}'`,
      ).toBe(true);
    }
  }

  // I-H2: no cycles — getAncestors never revisits id.
  for (const node of all.values()) {
    const ancestors = graph.getAncestors(node.id);
    const seen = new Set<string>();
    seen.add(node.id);
    for (const a of ancestors) {
      expect(
        seen.has(a.id),
        `I-H2: cycle detected at node '${node.id}' (ancestor '${a.id}' already visited)`,
      ).toBe(false);
      seen.add(a.id);
    }
  }

  // I-H3: byParent ↔ parentId bijection.
  // Forward: every child in getChildIds(p) has parentId === p.
  const allParents = new Set<string | null>();
  for (const node of all.values()) allParents.add(node.parentId);
  allParents.add(null);
  for (const p of allParents) {
    const childIds = graph.getChildIds(p);
    for (const cid of childIds) {
      const child = all.get(cid);
      expect(child, `I-H3: child '${cid}' under parent '${p}' not in getAllNodes`).toBeDefined();
      expect(
        child!.parentId,
        `I-H3: child '${cid}' reports parentId '${child!.parentId}' but is indexed under '${p}'`,
      ).toBe(p);
    }
  }
  // Reverse: every node n with parentId === p appears in getChildIds(p).
  for (const node of all.values()) {
    const siblings = graph.getChildIds(node.parentId);
    expect(
      siblings.includes(node.id),
      `I-H3: node '${node.id}' with parentId '${node.parentId}' missing from that parent's childIds`,
    ).toBe(true);
  }

  // I-H4: for every frame, frame.components.children.childrenIds === getChildIds(frame.id).
  // This is the regression-bug invariant — the shadow's projected list must
  // mirror the authoritative byParent index AFTER every structural mutation.
  for (const node of all.values()) {
    const children = node.components.children;
    if (!children) continue;
    const projected = graph.getChildIds(node.id);
    expect(
      children.childrenIds,
      `I-H4: frame '${node.id}' shadow childrenIds ${JSON.stringify(
        children.childrenIds,
      )} != authoritative ${JSON.stringify([...projected])}`,
    ).toEqual([...projected]);
  }

  // I-H5: getRootIds === getChildIds(null) === all nodes with parentId===null.
  const rootIds = graph.getRootIds();
  const rootFromNull = graph.getChildIds(null);
  expect(
    [...rootIds],
    'I-H5: getRootIds() and getChildIds(null) disagree',
  ).toEqual([...rootFromNull]);
  const rootsBySearch: string[] = [];
  for (const node of all.values()) {
    if (node.parentId === null) rootsBySearch.push(node.id);
  }
  // Sets (order is governed by fractional index; rootsBySearch is map iteration order).
  expect(
    new Set(rootIds),
    'I-H5: getRootIds() set disagrees with parentId===null set',
  ).toEqual(new Set(rootsBySearch));
}

/** I-C1 only — required components are always present. Callable in isolation
 *  so a regression test can pinpoint this family without running the full
 *  hierarchy suite. */
export function assertRequiredComponents(graph: SceneGraph): void {
  for (const node of graph.getAllNodes().values()) {
    expect(
      node.components.transform,
      `I-C1: node '${node.id}' missing transform component`,
    ).toBeDefined();
    expect(
      node.components.appearance,
      `I-C1: node '${node.id}' missing appearance component`,
    ).toBeDefined();
  }
}

/** I-I1 + I-I2 — map keys match node ids; no duplicate ids in the iteration. */
export function assertIdUniqueness(graph: SceneGraph): void {
  const all = graph.getAllNodes();
  const seenIds = new Set<string>();
  for (const [key, node] of all) {
    expect(
      seenIds.has(node.id),
      `I-I1: duplicate node id '${node.id}' in getAllNodes()`,
    ).toBe(false);
    seenIds.add(node.id);
    expect(node.id, `I-I2: Map key '${key}' doesn't match node.id '${node.id}'`).toBe(key);
  }
}

/** Offline runtime evidence. Contract gaps are observations, not assertions of desired behavior. */
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { WorkspaceTesting } from '../../packages/workspace/src/testing';
import { uniformValue } from '../../packages/shared/src/index';
import { LocalScene } from '../../packages/engine/src/scene';
import {
  baseNodeFromCrystalNode,
  diff,
  withNode,
  type CrystalNode,
} from '../../packages/crystal-format/src/index';
import type { CanvasAutocompleteCompleteRequest } from '../../packages/server/api-contracts/src/index';
import { acceptSuggestions } from '../../packages/client/product/src/features/canvas-autocomplete/accept/acceptSuggestion';
import { createDismissals } from '../../packages/client/product/src/features/canvas-autocomplete/accept/dismissals';
import { createEditHistoryBuffer } from '../../packages/client/product/src/features/canvas-autocomplete/editHistory/editHistoryBuffer';
import { createPatchPreview } from '../../packages/client/product/src/features/canvas-autocomplete/preview/patchPreview';
import { acquireProjection } from '../../packages/client/product/src/features/canvas-autocomplete/projection/docProjection';
import {
  createAutocompleteSession,
  type SessionTrigger,
} from '../../packages/client/product/src/features/canvas-autocomplete/runtime/session';
import type {
  Suggestion,
  ValidCompletion,
} from '../../packages/client/product/src/features/canvas-autocomplete/types';
import { runWorkspaceAction } from '../../packages/client/product/src/features/editor/core/workspace/workspaceActions';

interface Observation {
  readonly id: string;
  readonly scenarios: readonly string[];
  readonly expected: string;
  readonly observed: string;
  readonly meetsContract: boolean;
  readonly detail: Readonly<Record<string, unknown>>;
}

function node(
  pageId: string,
  id: string,
  type: CrystalNode['type'],
  parentId: string | null,
  extra: CrystalNode['attrs'] = {},
): CrystalNode {
  return {
    id,
    type,
    pageId,
    parentId,
    attrs: { name: id, x: 0, y: 0, w: 100, h: 80, ...extra },
    text: null,
  };
}

async function world() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `autocomplete-runtime-audit-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const projection = acquireProjection(doc);
  return { doc, page, projection };
}

function suggestion(
  pageId: string,
  revision: number,
  completion: ValidCompletion,
): Suggestion {
  return {
    requestId: 'synthetic-audit',
    shape: completion.addedIds.length ? 'insert' : 'edit',
    pageId,
    revision,
    completion,
    key: 'synthetic-audit',
    votes: 2,
  };
}

async function compoundAccept(failChild: boolean): Promise<Observation> {
  const { doc, page, projection } = await world();
  const originalAdd = page.sceneGraph.addNode;
  try {
    const base = projection.projection.current();
    const card = node(page.id, 'audit-card', 'frame', null);
    const child = node(page.id, 'audit-child', 'rect', card.id, {
      x: 10,
      y: 10,
      w: 20,
      h: 20,
    });
    const candidateDoc = withNode(withNode(base, card), child);
    const completion: ValidCompletion = {
      kind: 'patch',
      patch: diff(base, candidateDoc),
      candidateDoc,
      addedIds: [card.id, child.id],
      changedIds: [],
    };
    if (failChild) {
      page.sceneGraph.addNode = (...args: Parameters<typeof originalAdd>) => {
        if (args[0].id === child.id)
          throw new Error('synthetic child execution failure');
        return originalAdd.apply(page.sceneGraph, args);
      };
    }
    const result = await acceptSuggestions({
      doc,
      suggestions: [
        suggestion(page.id, projection.projection.revision, completion),
      ],
      currentRevision: () => projection.projection.revision,
    });
    const present = () => ({
      card: !!page.sceneGraph.getNode(card.id),
      child: !!page.sceneGraph.getNode(child.id),
    });
    const afterAccept = present();
    const undoLabel = doc.undo.peekUndoLabel();
    if (failChild) {
      return {
        id: 'R01',
        scenarios: ['S24'],
        expected:
          'A child execution failure leaves zero nodes from the compound suggestion.',
        observed: `${result.kind}; card=${afterAccept.card}, child=${afterAccept.child}`,
        meetsContract: !afterAccept.card && !afterAccept.child,
        detail: {
          injection:
            'Only the child addNode throws; the real workspace action and applyPatch run.',
          outcome: result.kind,
          applied: result.kind === 'applied' ? result.applied : 0,
          rejected:
            result.kind === 'stale'
              ? []
              : result.rejected.map((rejection) => rejection.reason),
          afterAccept,
          undoLabel,
        },
      };
    }
    doc.undo.undo();
    const afterOneUndo = present();
    doc.undo.redo();
    const afterOneRedo = present();
    return {
      id: 'R05',
      scenarios: ['S24'],
      expected:
        'One Undo removes a successfully accepted compound card; one Redo restores it.',
      observed: `accept=${JSON.stringify(afterAccept)}, undo=${JSON.stringify(afterOneUndo)}, redo=${JSON.stringify(afterOneRedo)}`,
      meetsContract:
        afterAccept.card &&
        afterAccept.child &&
        !afterOneUndo.card &&
        !afterOneUndo.child &&
        afterOneRedo.card &&
        afterOneRedo.child,
      detail: {
        outcome: result.kind,
        afterAccept,
        afterOneUndo,
        afterOneRedo,
        undoLabel,
        reloadMeasured: false,
      },
    };
  } finally {
    page.sceneGraph.addNode = originalAdd;
    projection.release();
  }
}

async function previewUnset(): Promise<Observation> {
  const { doc, page, projection } = await world();
  const local = new LocalScene(page.sceneGraph);
  const preview = createPatchPreview(() => local);
  try {
    const source = node(page.id, 'audit-rect', 'rect', null, {
      absolute: true,
    });
    page.sceneGraph.addNode(baseNodeFromCrystalNode(source).node, null);
    const base = projection.projection.current();
    const current = base.nodes.get(source.id)!;
    const attrs = { ...current.attrs };
    delete attrs.absolute;
    const candidateDoc = withNode(base, { ...current, attrs });
    const completion: ValidCompletion = {
      kind: 'patch',
      patch: diff(base, candidateDoc),
      candidateDoc,
      addedIds: [],
      changedIds: [source.id],
    };
    const shown = preview.show(completion);
    const previewParticipation =
      local.getEffectiveNode(source.id)?.components.layoutChild
        ?.participation ?? null;
    preview.clear();
    const result = await acceptSuggestions({
      doc,
      suggestions: [
        suggestion(page.id, projection.projection.revision, completion),
      ],
      currentRevision: () => projection.projection.revision,
    });
    const committedParticipation =
      page.sceneGraph.getNode(source.id)?.components.layoutChild
        ?.participation ?? null;
    return {
      id: 'R02',
      scenarios: ['S22', 'S24'],
      expected:
        'Preview and commit both remove the last optional layoutChild attribute.',
      observed: `preview=${previewParticipation}, commit=${committedParticipation}, outcome=${result.kind}`,
      meetsContract:
        shown &&
        previewParticipation === committedParticipation &&
        committedParticipation === null,
      detail: {
        patch: completion.patch,
        shown,
        previewParticipation,
        committedParticipation,
        outcome: result.kind,
        evidenceBoundary:
          'Real LocalScene effective components and real accept; no rendered solver/gesture measurement.',
      },
    };
  } finally {
    preview.clear();
    projection.release();
  }
}

async function intentFocus(): Promise<Observation[]> {
  const { doc, page, projection } = await world();
  for (const current of [
    node(page.id, 'group-A', 'frame', null),
    node(page.id, 'old-A', 'rect', 'group-A', { radius: 8 }),
    node(page.id, 'group-B', 'frame', null, { x: 700 }),
    node(page.id, 'focus-B', 'rect', 'group-B'),
  ]) {
    page.sceneGraph.addNode(
      baseNodeFromCrystalNode(current).node,
      current.parentId,
    );
  }
  const history = createEditHistoryBuffer({
    doc,
    projection: projection.projection,
  });
  const local = new LocalScene(page.sceneGraph);
  const preview = createPatchPreview(() => local);
  let deliver:
    | ((request: CanvasAutocompleteCompleteRequest) => void)
    | undefined;
  const session = createAutocompleteSession({
    doc,
    projection: projection.projection,
    editHistory: history,
    preview,
    dismissals: createDismissals(),
    transport: {
      complete: async (request) => {
        deliver?.(request);
        return { completions: [], timings: { totalMs: 0, providerMs: 0 } };
      },
      report: async () => undefined,
    },
    getPageId: () => page.id,
    getFocusIds: () => ['focus-B'],
    canSuggest: () => true,
    propagationEnabled: () => true,
    debounceMs: 0,
  });
  try {
    await runWorkspaceAction(doc, 'Synthetic radius edit in A', () =>
      page.sceneGraph.updateComponent('old-A', 'cornerRadius', {
        cornerRadius: uniformValue(12),
      }),
    );
    const capture = async (
      trigger: SessionTrigger,
    ): Promise<CanvasAutocompleteCompleteRequest> => {
      const next = new Promise<CanvasAutocompleteCompleteRequest>(
        (resolveRequest) => {
          deliver = resolveRequest;
        },
      );
      session.schedule(trigger);
      return next;
    };
    const selected = await capture({ kind: 'selection' });
    const accepted = await capture({ kind: 'accepted', focusIds: ['focus-B'] });
    return [selected, accepted].map((request, index) => {
      const regionHasOldA = request.region?.includes('id="old-A"') ?? false;
      const regionHasCurrentB =
        request.region?.includes('id="focus-B"') ?? false;
      const followsB =
        request.shape === 'insert'
          ? request.prompt.includes('id="focus-B"')
          : regionHasCurrentB && !regionHasOldA;
      return {
        id: index === 0 ? 'R03' : 'R04',
        scenarios: [index === 0 ? 'S14' : 'S25'],
        expected:
          index === 0
            ? 'Selecting independent B requests context for B.'
            : 'An accepted-followup trigger in B follows B instead of replaying the recent A edit.',
        observed: `shape=${request.shape}, editRegionHasOldA=${regionHasOldA}, editRegionHasB=${regionHasCurrentB}`,
        meetsContract: followsB,
        detail: {
          trigger: index === 0 ? 'selection' : 'accepted',
          actualFocusIds: ['focus-B'],
          recordedEditIds: history.recent().flatMap((record) => record.nodeIds),
          requestShape: request.shape,
          regionHasOldA,
          regionHasCurrentB,
          evidenceBoundary:
            'Real workspace/projection/edit history/session with fake transport. Accepted trigger is injected directly; full UI acceptance chain is not measured.',
        },
      };
    });
  } finally {
    session.dispose();
    history.dispose();
    projection.release();
  }
}

export async function runRuntimeAudit(): Promise<Observation[]> {
  return [
    await compoundAccept(true),
    await previewUnset(),
    ...(await intentFocus()),
    await compoundAccept(false),
  ];
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { json: { type: 'string' } },
    strict: true,
  });
  const probes = await runRuntimeAudit();
  const report = {
    mode: 'offline-runtime',
    date: new Date().toISOString().slice(0, 10),
    scope:
      'Synthetic documents only; fake transport; no private scene, network, or production edit.',
    command:
      'TSX_TSCONFIG_PATH=packages/client/product/tsconfig.json node --import tsx scripts/canvas-autocomplete/audit-runtime.ts --json <output-path>',
    passed: probes.filter((probe) => probe.meetsContract).length,
    gaps: probes.filter((probe) => !probe.meetsContract).length,
    probes,
  };
  const json = JSON.stringify(report, null, 2) + '\n';
  console.log(json);
  if (values.json) await writeFile(values.json, json);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

import {
  readTextFillRuns,
  textFragmentToPmJson,
  textSchema,
  captureTextRange,
  identifyTextFills,
  resolveEditDecision,
  type ValueSource,
} from '@repo/engine/nodes';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { applyMarkAtScope } from '../text/applyTextEdit';
import { generateId } from '@repo/shared';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import {
  resolveSceneTarget,
  textRangeReferenceForTarget,
  resolveInstanceCollectionItemsFromSource,
} from '@repo/engine/scene';
import { isRGBA, type Fill, type RGBA } from '@repo/paint';
import {
  applyColorModifier,
  bindingTargetKey,
  makeEvalContext,
} from '@repo/engine/tokens';
import { notify } from '@repo/ui-kit/feedback/notify';
import { getCurrentDoc } from '../engine/currentDoc';
import { findScenePage } from '../engine/scenePage';
import { useSceneStore } from '../stores/scene';
import { useSelectionStore } from '../stores/selection';
import { useActivePageStore } from '../stores/activePage';
import { sceneSelectionEquals } from '../selection/sceneSelection';
import { commitEditIntents } from '../workspace/semanticEdits';
import { sampledColorSource } from './sampledColorSource';
import { startColorSampling } from './startColorSampling';
import {
  copySampledColor,
  type SampledTokenRequest,
} from './sampledTokenWorkflow';

/** Apply sampled primary paints, or copy the color when no layer is selected. */
export function startSelectedFillSampling(
  onCreateToken?: (request: SampledTokenRequest) => void,
): (() => void) | null {
  const doc = getCurrentDoc();
  const graph = useSceneStore.getState().graph;
  const page = doc && graph ? findScenePage(doc, graph) : undefined;
  if (!doc || !graph || !page) return null;
  const source = { pageId: page.id, graph, components: doc.componentIndex };
  const selection = useSelectionStore.getState().selection;
  const selected = [...selection.targets.values()];
  const activePageId = useActivePageStore.getState().activePageId;
  const isCurrent = () =>
    getCurrentDoc() === doc &&
    useSceneStore.getState().graph === graph &&
    useActivePageStore.getState().activePageId === activePageId &&
    findScenePage(doc, graph)?.id === page.id &&
    sceneSelectionEquals(selection, useSelectionStore.getState().selection);
  const destinations = () =>
    selected.flatMap((target) => {
      const resolved = resolveSceneTarget({ ...source, target });
      if (!resolved) return [];
      const items: readonly Fill[] =
        target.kind === 'instance-layer'
          ? (resolved.node.components.fills?.fills ?? [])
          : (resolveInstanceCollectionItemsFromSource(
              source,
              resolved.node,
              'fills',
            ) ?? []);
      const text = resolved.node.components.text?.doc;
      const editsText = text !== undefined;
      const sourceText = text && textRangeReferenceForTarget(resolved);
      const textReference =
        text &&
        sourceText &&
        textSchema.nodeFromJSON(textFragmentToPmJson(text)).textContent ===
          textSchema.nodeFromJSON(textFragmentToPmJson(sourceText)).textContent
          ? sourceText
          : undefined;
      const property = editsText
        ? ({ kind: 'text-field', field: 'fills' } as const)
        : ({
            kind: 'component-field',
            component: 'fills',
            path: ['fills'],
          } as const);
      if (
        !resolveEditDecision({
          property,
          targets: [{ target, node: resolved.node }],
        }).enabled
      )
        return [];
      return [
        {
          target,
          items,
          text: editsText ? text : undefined,
          textReference,
          sources: resolved.node.components.valueSources?.sources,
        },
      ];
    });
  if (selected.length > 0 && destinations().length === 0) return null;
  const apply = (
    color: RGBA,
    bindingSource: ValueSource | null,
    path?: string,
  ) => {
    if (!isCurrent()) return;
    const resolvedColor = path ? doc.tokenStore.resolve(path) : null;
    const tokenColor =
      resolvedColor?.kind === 'Resolved' && isRGBA(resolvedColor.value)
        ? resolvedColor.value
        : null;
    const sourceColor =
      tokenColor && bindingSource?.modifier
        ? (applyColorModifier(
            tokenColor,
            bindingSource.modifier,
            makeEvalContext(doc.tokenStore.getResolutionContext(), new Set()),
          ) ?? tokenColor)
        : tokenColor;
    const source = sourceColor ? bindingSource : null;
    const intents: EditIntent[] = [];
    for (const {
      target,
      items,
      sources,
      text,
      textReference,
    } of destinations()) {
      if (text) {
        const context = getActiveTextEditingContext();
        const active =
          target.kind === 'node' &&
          context?.nodeId === target.nodeId &&
          context.fragment === text
            ? context
            : undefined;
        const selection = active?.view.state.selection;
        const selectedRange =
          selection && !selection.empty
            ? { from: selection.from, to: selection.to }
            : undefined;
        const replace = (fills: readonly Fill[]) => {
          const index = fills.findIndex((fill) => fill.visible);
          const current = fills[index];
          const next = {
            ...(current ?? {
              opacity: 1,
              visible: true,
              referenceId: generateId(),
            }),
            paint: {
              type: 'solid' as const,
              color: sourceColor ?? {
                ...color,
                a: current?.paint.type === 'solid' ? current.paint.color.a : 1,
              },
            },
          };
          return identifyTextFills(
            index < 0
              ? [...fills, next]
              : fills.map((fill, position) =>
                  position === index ? next : fill,
                ),
          );
        };
        if (active && selection?.empty) {
          const marks =
            active.view.state.storedMarks ?? selection.$from.marks();
          const fills = marks.find((mark) => mark.type.name === 'fills')?.attrs
            .value as readonly Fill[] | undefined;
          void applyMarkAtScope(
            { kind: 'cursor', nodeId: active.nodeId, pos: selection.from },
            [active.nodeId],
            'fills',
            replace(fills ?? items),
          ).catch((error) =>
            notify(
              error instanceof Error
                ? error.message
                : 'Could not apply sampled Fill',
              { severity: 'error' },
            ),
          );
          continue;
        }
        const runs = readTextFillRuns(text, items, selectedRange);
        if (runs.length === 0) {
          intents.push(
            createSetPropertyIntent(
              target,
              { kind: 'text-field', field: 'fills' },
              replace(items),
            ),
          );
          continue;
        }
        for (const run of runs) {
          const addressedRange = { from: run.from, to: run.to };
          const range = textReference
            ? captureTextRange(textReference, addressedRange)
            : addressedRange;
          const next = replace(run.fills);
          intents.push(
            createSetPropertyIntent(
              target,
              { kind: 'text-field', field: 'fills', range },
              next,
            ),
          );
          if (source && sourceColor) {
            const index = next.findIndex((fill) => fill.visible);
            const fill = next[index];
            if (fill?.referenceId)
              intents.push({
                kind: 'set-binding-source',
                target,
                binding: {
                  kind: 'fill',
                  fillKey: fill.referenceId,
                  field: 'paint',
                  range,
                  itemIndex: index,
                },
                source,
              });
          }
        }
        continue;
      }
      const index = items.findIndex((fill) => fill.visible);
      const current = items[index];
      if (!current) {
        const itemId = generateId();
        intents.push({
          kind: 'insert-collection-item',
          target,
          collection: 'fills',
          itemId,
          item: {
            paint: {
              type: 'solid',
              color: sourceColor ?? { ...color, a: 1 },
            },
            opacity: 1,
            visible: true,
          },
        });
        if (source && sourceColor)
          intents.push({
            kind: 'set-binding-source',
            target,
            binding: {
              kind: 'fill',
              fillKey: itemId,
              field: 'paint',
              itemIndex: items.length,
            },
            source,
          });
        continue;
      }
      const itemId = current.referenceId ?? generateId();
      const binding = {
        kind: 'fill',
        fillKey: itemId,
        field: 'paint',
        itemIndex: index,
      } as const;
      if (sources?.[bindingTargetKey(binding)]) {
        intents.push({ kind: 'clear-binding', target, binding });
      }
      intents.push({
        kind: 'update-collection-item',
        target,
        collection: 'fills',
        itemId,
        itemIndex: index,
        changes: {
          paint: {
            type: 'solid',
            color: sourceColor ?? {
              ...color,
              a: current.paint.type === 'solid' ? current.paint.color.a : 1,
            },
          },
        },
      });
      if (source && sourceColor)
        intents.push({
          kind: 'set-binding-source',
          target,
          binding: {
            kind: 'fill',
            fillKey: itemId,
            field: 'paint',
            itemIndex: index,
          },
          source,
        });
    }
    void commitEditIntents('Sample fill color', intents, graph).catch(
      (error: unknown) =>
        notify(
          error instanceof Error
            ? error.message
            : 'Could not apply sampled color',
          { severity: 'error' },
        ),
    );
  };
  return startColorSampling(
    (color, sample) => {
      if (!isCurrent()) return;
      if (sample?.createToken) {
        onCreateToken?.({
          color,
          sample,
          isCurrent,
          onCreated: (token) => {
            if (token.type !== 'color' || !isCurrent()) return;
            apply(color, { source: `{${token.name}}` }, token.name);
          },
        });
        return;
      }
      const sampledSource = sample?.shiftKey
        ? sampledColorSource(sample)
        : null;
      if (selected.length === 0) {
        void copySampledColor(
          color,
          sample,
          sampledSource?.type === 'color' ? sampledSource.path : undefined,
        ).catch((error: unknown) =>
          notify(
            error instanceof Error
              ? error.message
              : 'Could not copy sampled color',
            { severity: 'error' },
          ),
        );
        return;
      }
      apply(
        color,
        sampledSource?.type === 'color' ? sampledSource.source : null,
        sampledSource?.path,
      );
    },
    () => {},
  );
}

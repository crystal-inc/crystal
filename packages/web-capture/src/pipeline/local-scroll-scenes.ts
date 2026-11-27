import type { WebImportLayerNode } from '@repo/api-contracts';
import { CaptureLimitError, type CaptureHost } from '../capture-host';
import { withinMs } from '../capture-deadline';
import {
  extractPageLayers,
  type ExtractPageLayersDeps,
  type PageLayerExtractionV1,
} from '../extract-page-layers';
import { countNodes } from './clip-editable-layers';
import type { EditableScrollPlan } from './editable-scroll-states';
import type { CapturePinnedRange } from './scroll-regions';
import { settleCaptureViewport } from './settle-viewport';
import { rekeyLocalComponent } from './local-component-keys';
import { mergeLocalCaptureResources } from './local-capture-resources';
import { attachLocalScrollFacts } from './attach-local-scroll-facts';
import {
  observeLocalScrollComponentScope,
  type LocalScrollComponent,
} from './local-scroll-components';
import { captureLocalScrollContent } from './local-scroll-content';

type SceneControl = NonNullable<
  NonNullable<WebImportLayerNode['interaction']>['scrollScene']
>['controls'][number];

/** Local content observation: no page scroll coordinates are mistaken for new document instances. */
function observeScene({
  rootKey,
  identityKey,
  excludedControlKeys,
}: {
  rootKey: string;
  identityKey: string;
  excludedControlKeys: number[];
}) {
  const state = globalThis as unknown as Record<string, unknown>;
  const root = state[rootKey];
  if (!(root instanceof Element) || !root.isConnected)
    throw new Error('CRYSTAL_CAPTURE_ROOT_DETACHED');
  const identity = state[identityKey] as {
    ids: WeakMap<Element, number>;
    next: number;
  };
  const keyOf = (el: Element) => {
    let key = identity.ids.get(el);
    if (key === undefined) {
      key = identity.next++;
      identity.ids.set(el, key);
    }
    return key;
  };
  const excluded = new Set(excludedControlKeys);
  const buttons = Array.from(root.querySelectorAll('button')).filter(
    (button) => !button.form && !excluded.has(keyOf(button)),
  );
  const selected = buttons.find(
    (button) =>
      ['true', 'step', 'page'].includes(
        button.getAttribute('aria-current') ?? '',
      ) || button.getAttribute('aria-selected') === 'true',
  );
  const group = selected?.closest('nav,[role="tablist"],[role="group"]');
  const selectors =
    group && root.contains(group)
      ? Array.from(group.querySelectorAll('button'))
          .filter((button) => !button.form && !excluded.has(keyOf(button)))
          .slice(0, 24)
      : [];
  const controls: SceneControl[] = selectors.map((button, index) => ({
    sourceKey: keyOf(button),
    action: 'select',
    index,
  }));
  for (const button of buttons.slice(0, 64)) {
    if (selectors.includes(button)) continue;
    const label = button.getAttribute('aria-label') ?? '';
    const action = /\b(next)\b/i.test(label)
      ? 'next'
      : /\b(previous|prev)\b/i.test(label)
        ? 'previous'
        : /\b(close|exit)\b/i.test(label)
          ? 'exit'
          : null;
    if (action) controls.push({ sourceKey: keyOf(button), action });
  }
  const rect = root.getBoundingClientRect();
  // Relative geometry excludes movement of the sticky owner while retaining local visual changes.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  const poses = [];
  const pose = (element: Element) => {
    const box = element.getBoundingClientRect(),
      css = getComputedStyle(element);
    const round = (value: number) => Math.round(value * 100) / 100;
    return [
      round(box.left - rect.left),
      round(box.top - rect.top),
      round(box.width),
      round(box.height),
      css.display,
      css.visibility,
      css.opacity,
      css.backgroundColor,
      css.color,
      css.filter,
    ];
  };
  poses.push(pose(root));
  while (poses.length < 256 && walker.nextNode())
    poses.push(pose(walker.currentNode as Element));
  const signature = JSON.stringify([
    (root.textContent ?? '').trim().slice(0, 32768),
    Array.from(root.querySelectorAll('img'))
      .slice(0, 128)
      .map((image) => image.currentSrc || image.src),
    poses,
  ]);
  return {
    signature,
    selectedIndex: selected ? selectors.indexOf(selected) : -1,
    controls,
    width: rect.width,
    height: rect.height,
  };
}

function walk(
  node: WebImportLayerNode,
  visit: (node: WebImportLayerNode) => void,
): void {
  visit(node);
  if (node.kind === 'frame')
    node.children.forEach((child) => walk(child, visit));
}

/** One story's states, decided by observing it before anything is extracted. */
export interface PlannedLocalScene {
  readonly range: CapturePinnedRange;
  /** What the initial view showed; extraction reuses every observation planning made. */
  readonly initial: SceneObservation;
  /** Where each state after the initial one is sampled, where it starts, and what it showed. */
  readonly states: readonly {
    readonly top: number;
    readonly from: number;
    readonly observation: SceneObservation;
  }[];
  readonly continuous: boolean;
  readonly limited: boolean;
  /** The state allowance that truncated it, when that, not the sample cap, did. */
  readonly bound?: number;
}

export interface PlannedLocalScenes {
  readonly scenes: readonly PlannedLocalScene[];
  /** Stories planning found the state bound spent for; extraction plans them from what is kept. */
  readonly deferred: readonly CapturePinnedRange[];
}

/** Every story of one capture shares this many states, initial views included. */
const MAX_SCENE_STATES = 24;

type SceneObservation = ReturnType<typeof observeScene>;

type ScenePlanContext = Pick<
  EditableScrollPlan,
  'key' | 'initial' | 'nativeComponents'
>;

/**
 * Decide which sticky stories get states, and which, before the page is
 * collapsed or extracted: only a story with states may give up its distance.
 */
export async function planLocalScrollScenes(
  host: CaptureHost,
  plan: ScenePlanContext & Pick<EditableScrollPlan, 'regions'>,
  deps: ExtractPageLayersDeps,
): Promise<PlannedLocalScenes> {
  const ranges = plan.regions
    .filter((region) => region.document)
    .flatMap((region) => region.pinnedRanges ?? []);
  const scenes: PlannedLocalScene[] = [];
  const deferred: CapturePinnedRange[] = [];
  let totalStates = 0;
  try {
    for (const range of ranges) {
      if (!range.rootKey || range.ownerSourceKey === undefined) continue;
      const availableStates = MAX_SCENE_STATES - totalStates;
      if (availableStates < 2) {
        deferred.push(range);
        continue;
      }
      const scene = await planLocalScene(
        host,
        plan,
        deps,
        range,
        availableStates,
      );
      scenes.push(scene);
      totalStates += scene.states.length + 1;
    }
  } finally {
    await withinMs(
      settleCaptureViewport(host, {
        left: plan.initial.x,
        top: plan.initial.y,
      }),
      deps.limits.maxEvaluateMs,
      'restore source after planning local scenes',
    );
  }
  return { scenes, deferred };
}

/** Observe one story's states within `availableStates`, its initial view included. */
async function planLocalScene(
  host: CaptureHost,
  plan: ScenePlanContext,
  deps: ExtractPageLayersDeps,
  range: CapturePinnedRange,
  availableStates: number,
): Promise<PlannedLocalScene> {
  const step = <T>(label: string, work: Promise<T>) =>
    withinMs(work, deps.limits.maxEvaluateMs, label);
  const rootKey = range.rootKey!;
  const observeAt = async (top: number) => {
    await step(
      'settle local story state',
      settleCaptureViewport(host, { left: plan.initial.x, top }),
    );
    return step(
      'observe local story state',
      host.evaluate(observeScene, {
        rootKey,
        identityKey: `${plan.key}_identity`,
        excludedControlKeys: (plan.nativeComponents ?? []).flatMap(
          (component) =>
            component.facts.controls.map((control) => control.sourceKey),
        ),
      }),
    );
  };
  const initial = await observeAt(Math.min(plan.initial.y, range.start));
  let previous = initial,
    previousTop = range.start;
  const states: PlannedLocalScene['states'][number][] = [];
  let continuous = false,
    limited = false,
    bounded = false;
  const samples = [range.start + 1];
  for (
    let top = range.start + plan.initial.height / 2;
    top < range.activeEnd;
    top += plan.initial.height
  ) {
    if (samples.length >= 23) {
      limited = true;
      break;
    }
    samples.push(top);
  }
  samples.push(Math.min(range.end - 1, range.activeEnd + 1));
  for (const [sampleIndex, sample] of samples.entries()) {
    const outgoing = sampleIndex === samples.length - 1;
    // Preserve the leave pose even when bounded active sampling is incomplete.
    if (!outgoing && states.length + 1 >= availableStates - 1) {
      limited = bounded = true;
      continue;
    }
    const observation = await observeAt(sample);
    if (!outgoing && observation.signature === previous.signature) {
      previousTop = sample;
      continue;
    }
    let from = outgoing ? range.activeEnd : sample;
    if (!outgoing && sample > previousTop + 1) {
      let low = previousTop,
        high = sample;
      for (let iteration = 0; iteration < 12 && high - low > 1; iteration++) {
        const middle = Math.floor((low + high) / 2),
          probe = await observeAt(middle);
        if (
          probe.signature !== previous.signature &&
          probe.signature !== observation.signature
        ) {
          continuous = true;
          break;
        }
        if (probe.signature === previous.signature) low = middle;
        else high = middle;
      }
      from = continuous ? sample : high;
    }
    states.push({ top: sample, from, observation });
    previous = observation;
    previousTop = sample;
  }
  return {
    range,
    initial,
    states,
    continuous,
    limited,
    ...(bounded ? { bound: availableStates } : {}),
  };
}

/** Keep one sticky owner; alternatives become native-editable local variants during conversion. */
export async function captureLocalScrollScenes(
  host: CaptureHost,
  base: PageLayerExtractionV1,
  deps: ExtractPageLayersDeps,
  plan: EditableScrollPlan,
): Promise<PageLayerExtractionV1> {
  const step = <T>(label: string, work: Promise<T>) =>
    withinMs(work, deps.limits.maxEvaluateMs, label);
  const planned = plan.scenes ?? { scenes: [], deferred: [] };
  // The bound counts the states stories keep; a deferred story is planned from what is left.
  let keptStates = 0,
    bounded = false;
  const pending: {
    owner: Extract<WebImportLayerNode, { kind: 'frame' }>;
    range: CapturePinnedRange;
    variants: {
      tree: WebImportLayerNode;
      from: number;
      observation: SceneObservation;
    }[];
  }[] = [];
  try {
    for (const item of [...planned.scenes, ...planned.deferred]) {
      const range = 'range' in item ? item.range : item;
      let owner: WebImportLayerNode | undefined;
      walk(base.layerTree.root, (node) => {
        if (node.interaction?.sourceKey === range.ownerSourceKey) owner = node;
      });
      if (!owner || owner.kind !== 'frame') continue;
      const availableStates = MAX_SCENE_STATES - keptStates;
      if (!('range' in item) && availableStates < 2) {
        bounded = true;
        continue;
      }
      // A story planned short of states gets those a dropped story left.
      const scene =
        'range' in item &&
        (item.bound === undefined || item.bound >= availableStates)
          ? item
          : await planLocalScene(host, plan, deps, range, availableStates);
      const rootKey = range.rootKey!,
        identityKey = `${plan.key}_identity`;
      const nativeControlKeys = (components: readonly LocalScrollComponent[]) =>
        components.flatMap((component) =>
          component.facts.controls.map((control) => control.sourceKey),
        );
      const observe = (components: readonly LocalScrollComponent[]) =>
        step(
          'observe local story state',
          host.evaluate(observeScene, {
            rootKey,
            identityKey,
            excludedControlKeys: nativeControlKeys(components),
          }),
        );
      const variants: (typeof pending)[number]['variants'] = [
        {
          tree: structuredClone(owner),
          from: range.start,
          observation: scene.initial,
        },
      ];
      pending.push({ owner, range, variants });
      for (const { top: sample, from, observation } of scene.states) {
        await step(
          'settle local story state',
          settleCaptureViewport(host, { left: plan.initial.x, top: sample }),
        );
        const used =
          countNodes(base.layerTree.root) +
          pending.reduce(
            (sum, item) =>
              sum +
              item.variants
                .slice(1)
                .reduce((n, variant) => n + countNodes(variant.tree), 0) +
              1,
            0,
          );
        const scoped = await step(
          'observe nested local scroll controls',
          observeLocalScrollComponentScope(
            host,
            plan.key,
            rootKey,
            false,
            deps.probeControls !== false,
          ),
        );
        const retainedObservation = await observe(scoped.components);
        const localDeps = {
          ...deps,
          limits: {
            ...deps.limits,
            maxLayerNodes: Math.max(0, deps.limits.maxLayerNodes - used),
          },
        };
        let capture = await extractPageLayers(host, {
          ...localDeps,
          rootKey,
          identityKey,
          retainSourceSubtrees: scoped.components.map(
            (component) => component.sourceKey,
          ),
          viewport: {
            x: 0,
            y: 0,
            width: observation.width,
            height: observation.height,
          },
        });
        if (capture.layerTree.root.kind !== 'frame') continue;
        attachLocalScrollFacts(
          capture,
          scoped.components,
          scoped.discoveredCount,
        );
        capture = await captureLocalScrollContent(host, capture, localDeps, {
          ...plan,
          nativeComponents: scoped.components,
        });
        mergeLocalCaptureResources(base, capture, deps);
        capture.layerTree.root.rect.x = 0;
        capture.layerTree.root.rect.y = 0;
        variants.push({
          tree: capture.layerTree.root,
          from,
          observation: retainedObservation,
        });
      }
      if (variants.length >= 2) keptStates += variants.length;
      if (scene.continuous)
        base.warnings.push({
          code: 'EXTRACTOR_PARTIAL',
          severity: 'warning',
          message:
            'Continuous scroll effects were retained as local editable samples; intermediate motion was not reconstructed',
        });
      if (scene.limited)
        base.warnings.push({
          code: 'EXTRACTOR_PARTIAL',
          severity: 'warning',
          message:
            'Local scene coverage was truncated at the bounded sample/state limit; the initial and leave poses were retained',
        });
    }
  } catch (error) {
    if (!(error instanceof CaptureLimitError)) throw error;
    base.warnings.push({
      code: 'CAPTURE_LIMIT_EXCEEDED',
      severity: 'warning',
      message:
        'Local component states were truncated at the aggregate capture budget',
    });
  } finally {
    // Dispose restores all registries; settle once so a remounted source scene is also restored.
    await step(
      'restore source before finishing local scenes',
      settleCaptureViewport(host, {
        left: plan.initial.x,
        top: plan.initial.y,
      }),
    );
  }
  if (bounded)
    base.warnings.push({
      code: 'EXTRACTOR_PARTIAL',
      severity: 'warning',
      message:
        'Local scene coverage reached its aggregate state bound; later owners retain their initial editable view',
    });
  for (const { owner, range, variants } of pending) {
    if (variants.length < 2) continue;
    const controls: SceneControl[] = [];
    const states = [];
    for (const [index, variant] of variants.entries()) {
      const remap = await rekeyLocalComponent(
        host,
        variant.tree,
        `${plan.key}_identity`,
      );
      if (variant.tree.interaction) delete variant.tree.interaction.position;
      variant.tree.rect.x = 0;
      variant.tree.rect.y = 0;
      variant.tree.name =
        index === 0
          ? 'Initial view'
          : variant.from >= range.activeEnd
            ? 'Outgoing view'
            : `Scene ${index}`;
      const sourceKey = variant.tree.interaction?.sourceKey;
      if (sourceKey === undefined) continue;
      states.push({ sourceKey, from: variant.from });
      for (const control of variant.observation.controls) {
        const key = remap.get(control.sourceKey);
        if (key === undefined) continue;
        const target =
          control.action === 'select'
            ? variants.findIndex(
                (candidate) =>
                  candidate.from < range.activeEnd &&
                  candidate.observation.selectedIndex === control.index,
              )
            : -1;
        if (control.action === 'select' && target < 0) continue;
        if (controls.length >= 128) {
          if (
            !base.warnings.some(
              (warning) =>
                warning.message ===
                'Local scene controls were truncated at the transport limit',
            )
          )
            base.warnings.push({
              code: 'EXTRACTOR_PARTIAL',
              severity: 'warning',
              message:
                'Local scene controls were truncated at the transport limit',
            });
          continue;
        }
        controls.push({
          ...control,
          sourceKey: key,
          ...(target >= 0 ? { index: target } : {}),
        });
      }
    }
    owner.children = variants.map((variant) => variant.tree);
    owner.fills = [];
    owner.opacity = 1;
    owner.cornerRadius = 0;
    owner.clipsContent = false;
    delete owner.layout;
    owner.interaction = {
      ...owner.interaction,
      scrollScene: {
        start: range.start,
        end: range.end,
        activeEnd: range.activeEnd,
        top: range.top ?? 0,
        initialIndex: 0,
        states,
        controls,
      },
    };
    delete owner.interaction.position;
  }
  return { ...base, nodeCount: countNodes(base.layerTree.root) };
}

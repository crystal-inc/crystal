import { canonicalJsonStringify } from '@repo/shared';
import { EditorState } from 'prosemirror-state';
import type { Fill } from '@repo/paint';
import type * as Y from 'yjs';
import type { BaseNode, ValueSource } from '../../nodes/types';
import {
  createStandaloneTextFragment,
  textFragmentToPmJson,
} from '../../nodes/text/textDocFragment';
import { textSchema } from '../../nodes/text/schema';
import {
  readTextFillRuns,
  readTextRangeFills,
  type TextFillRun,
} from '../../nodes/text/textFills';
import {
  captureTextRange,
  resolveTextRange,
  subtractTextRange,
} from '../../nodes/text/textRange';
import type { TextAbsoluteRange } from '../../nodes/text/textDocFragment';
import {
  bindingTargetKey,
  parseBindingTargetKey,
  type BindingTarget,
} from './targets';

type FillTarget = Extract<BindingTarget, { kind: 'fill' }>;

function addressedValue(fills: readonly Fill[], target: FillTarget): unknown {
  const fill = fills.find((fill) => fill.referenceId === target.fillKey);
  if (!fill) return undefined;
  if (target.field === 'opacity') return fill.opacity;
  if (target.stopId === undefined) return fill.paint;
  return fill.paint.type === 'solid' ||
    fill.paint.type === 'image' ||
    fill.paint.type === 'program'
    ? undefined
    : fill.paint.stops.find((stop) => stop.id === target.stopId)?.color;
}

function sameValue(left: unknown, right: unknown): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    canonicalJsonStringify(left) === canonicalJsonStringify(right)
  );
}

function unchangedRanges(
  before: readonly TextFillRun[],
  after: readonly TextFillRun[],
  target: FillTarget,
  range: TextAbsoluteRange,
  inheritedOnly = false,
): TextAbsoluteRange[] {
  const boundaries = [
    ...new Set([
      range.from,
      range.to,
      ...before.flatMap((run) => [run.from, run.to]),
      ...after.flatMap((run) => [run.from, run.to]),
    ]),
  ]
    .filter((pos) => pos >= range.from && pos <= range.to)
    .sort((a, b) => a - b);
  const result: TextAbsoluteRange[] = [];
  for (let index = 1; index < boundaries.length; index++) {
    const from = boundaries[index - 1]!;
    const to = boundaries[index]!;
    const old = before.find((run) => run.from <= from && run.to >= to);
    const next = after.find((run) => run.from <= from && run.to >= to);
    if (
      !old ||
      !next ||
      (inheritedOnly && (!old.inherited || next.inherited)) ||
      !sameValue(
        addressedValue(old.fills, target),
        addressedValue(next.fills, target),
      )
    )
      continue;
    const previous = result[result.length - 1];
    if (previous?.to === from)
      result[result.length - 1] = { from: previous.from, to };
    else result.push({ from, to });
  }
  return result;
}

/** Keep unbound marked runs outside a surviving default source's ownership. */
export function preserveTextFillInheritance(
  before: BaseNode,
  after: BaseNode,
): BaseNode {
  const oldText = before.components.text;
  const newText = after.components.text;
  if (oldText === undefined || newText === undefined) return after;
  const oldDefaults = before.components.fills?.fills ?? [];
  const newDefaults = after.components.fills?.fills ?? [];
  const retainsDefaultSource = Object.keys(
    before.components.valueSources?.sources ?? {},
  ).some((key) => {
    try {
      const target = parseBindingTargetKey(key);
      return (
        target.kind === 'fill' &&
        target.range === undefined &&
        sameValue(
          addressedValue(oldDefaults, target),
          addressedValue(newDefaults, target),
        )
      );
    } catch {
      return false;
    }
  });
  if (!retainsDefaultSource) return after;
  const explicit = readTextFillRuns(oldText.doc, oldDefaults).filter(
    (run) => !run.inherited,
  );
  if (explicit.length === 0) return after;
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(newText.doc));
  let tr = EditorState.create({ schema: textSchema, doc }).tr;
  const mark = textSchema.marks.fills.create({ value: newDefaults });
  for (const run of explicit) tr = tr.addMark(run.from, run.to, mark);
  return {
    ...after,
    components: {
      ...after.components,
      text: { ...newText, doc: createStandaloneTextFragment(tr.doc.toJSON()) },
    },
  };
}

/** Retain ownership only where its stable paint address and authored value survive. */
export function reconcileTextFillSources(
  before: BaseNode,
  after: BaseNode,
  edited: TextAbsoluteRange | undefined,
  reference: Y.XmlFragment = before.components.text!.doc,
  normalizeIdentities = false,
): Record<string, ValueSource> {
  const sources = { ...(before.components.valueSources?.sources ?? {}) };
  const beforeDoc = before.components.text?.doc;
  const afterDoc = after.components.text?.doc;
  if (!beforeDoc || !afterDoc) return sources;
  const oldRuns = readTextFillRuns(
    beforeDoc,
    before.components.fills?.fills ?? [],
  );
  const newRuns = readTextFillRuns(
    afterDoc,
    after.components.fills?.fills ?? [],
  );
  for (const [key, source] of Object.entries(sources)) {
    let target;
    try {
      target = parseBindingTargetKey(key);
    } catch {
      continue;
    }
    if (target.kind !== 'fill') continue;
    if (target.range === undefined) {
      if (
        !sameValue(
          addressedValue(before.components.fills?.fills ?? [], target),
          addressedValue(after.components.fills?.fills ?? [], target),
        )
      )
        delete sources[key];
      if (edited !== undefined) {
        for (const range of unchangedRanges(
          oldRuns,
          newRuns,
          target,
          edited,
          true,
        ))
          sources[
            bindingTargetKey({
              ...target,
              range: captureTextRange(reference, range),
            })
          ] = source;
      }
      continue;
    }
    const previous = resolveTextRange(reference, target.range);
    const retained = unchangedRanges(oldRuns, newRuns, target, previous);
    if (
      retained.length === 1 &&
      retained[0]!.from === previous.from &&
      retained[0]!.to === previous.to
    )
      continue;
    delete sources[key];
    for (const range of retained)
      sources[
        bindingTargetKey({
          ...target,
          range: captureTextRange(reference, range),
        })
      ] = source;
  }
  if (normalizeIdentities && before.components.valueSources !== undefined) {
    const baseline = readTextRangeFills(
      beforeDoc,
      before.components.fills?.fills ?? [],
      edited,
    );
    const normalized = readTextRangeFills(
      afterDoc,
      after.components.fills?.fills ?? [],
      edited,
    );
    if (baseline !== undefined && normalized !== undefined) {
      // A common displayed list can represent independently keyed run paints.
      // Its surviving identities identify retained layers even after removal;
      // a positional fallback alone would rebind a deleted layer to its neighbor.
      for (const [key, source] of Object.entries(
        before.components.valueSources?.sources ?? {},
      )) {
        let target;
        try {
          target = parseBindingTargetKey(key);
        } catch {
          continue;
        }
        if (target.kind !== 'fill') continue;
        const owned =
          target.range === undefined
            ? undefined
            : resolveTextRange(reference, target.range);
        for (const run of oldRuns) {
          if (owned === undefined && !run.inherited) continue;
          const index = run.fills.findIndex(
            (fill) => fill.referenceId === target.fillKey,
          );
          const commonFill = baseline[index];
          const oldFill = run.fills[index];
          const nextFill =
            commonFill?.referenceId === undefined
              ? undefined
              : normalized.find(
                  (fill) => fill.referenceId === commonFill.referenceId,
                );
          if (oldFill === undefined || nextFill?.referenceId === undefined)
            continue;
          let stopId = target.stopId;
          if (stopId !== undefined) {
            if (
              oldFill.paint.type === 'solid' ||
              oldFill.paint.type === 'image' ||
              oldFill.paint.type === 'program' ||
              nextFill.paint.type === 'solid' ||
              nextFill.paint.type === 'image' ||
              nextFill.paint.type === 'program'
            )
              continue;
            stopId =
              nextFill.paint.stops[
                oldFill.paint.stops.findIndex((stop) => stop.id === stopId)
              ]?.id;
            if (stopId === undefined) continue;
          }
          if (
            target.fillKey === nextFill.referenceId &&
            target.stopId === stopId
          )
            continue;
          const remapped: FillTarget = {
            ...target,
            fillKey: nextFill.referenceId,
            ...(stopId === undefined ? {} : { stopId }),
          };
          if (
            !sameValue(
              addressedValue(run.fills, target),
              addressedValue(normalized, remapped),
            )
          )
            continue;
          const from = Math.max(
            run.from,
            edited?.from ?? run.from,
            owned?.from ?? run.from,
          );
          const to = Math.min(
            run.to,
            edited?.to ?? run.to,
            owned?.to ?? run.to,
          );
          if (from >= to) continue;
          sources[
            bindingTargetKey({
              ...remapped,
              range: captureTextRange(reference, { from, to }),
            })
          ] = source;
        }
      }
    }
  }
  return sources;
}

/** One ranged source owns only its addressed item field; older overlaps are split. */
export function setScopedTextFillSource(
  sources: Readonly<Record<string, ValueSource>>,
  target: FillTarget,
  source: ValueSource | undefined,
  reference: Y.XmlFragment,
): Record<string, ValueSource> {
  const next = { ...sources };
  if (target.range !== undefined) {
    const edited = resolveTextRange(reference, target.range);
    for (const [key, previousSource] of Object.entries(sources)) {
      let previous;
      try {
        previous = parseBindingTargetKey(key);
      } catch {
        continue;
      }
      if (
        previous.kind !== 'fill' ||
        previous.range === undefined ||
        previous.fillKey !== target.fillKey ||
        previous.field !== target.field ||
        previous.stopId !== target.stopId
      )
        continue;
      const old = resolveTextRange(reference, previous.range);
      if (old.to <= edited.from || old.from >= edited.to) continue;
      delete next[key];
      for (const range of subtractTextRange(old, edited))
        next[
          bindingTargetKey({
            ...previous,
            range: captureTextRange(reference, range),
          })
        ] = previousSource;
    }
  }
  const key = bindingTargetKey(target);
  if (source === undefined) delete next[key];
  else next[key] = source;
  return next;
}

/** Preserve untouched inherited bindings when a token write first creates a mark. */
export function inheritedTextFillSources(
  before: BaseNode,
  after: BaseNode,
  edited: TextAbsoluteRange,
  reference: Y.XmlFragment,
): Record<string, ValueSource> {
  const sources: Record<string, ValueSource> = {};
  if (!before.components.text || !after.components.text) return sources;
  const oldRuns = readTextFillRuns(
    before.components.text.doc,
    before.components.fills?.fills ?? [],
  );
  const nextRuns = readTextFillRuns(
    after.components.text.doc,
    after.components.fills?.fills ?? [],
  );
  for (const [key, source] of Object.entries(
    before.components.valueSources?.sources ?? {},
  )) {
    let target;
    try {
      target = parseBindingTargetKey(key);
    } catch {
      continue;
    }
    if (target.kind !== 'fill' || target.range !== undefined) continue;
    for (const range of unchangedRanges(
      oldRuns,
      nextRuns,
      target,
      edited,
      true,
    ))
      sources[
        bindingTargetKey({
          ...target,
          range: captureTextRange(reference, range),
        })
      ] = source;
  }
  return sources;
}

/** Re-captured ranges can have new handles while addressing the same live text. */
export function hasScopedTextFillSource(
  node: BaseNode,
  target: FillTarget,
  reference: Y.XmlFragment,
): boolean {
  if (target.range === undefined)
    return (
      node.components.valueSources?.sources[bindingTargetKey(target)] !==
      undefined
    );
  const addressed = resolveTextRange(reference, target.range);
  for (const key of Object.keys(node.components.valueSources?.sources ?? {})) {
    let candidate;
    try {
      candidate = parseBindingTargetKey(key);
    } catch {
      continue;
    }
    if (
      candidate.kind !== 'fill' ||
      candidate.fillKey !== target.fillKey ||
      candidate.field !== target.field ||
      candidate.stopId !== target.stopId
    )
      continue;
    if (candidate.range === undefined) {
      if (
        node.components.text !== undefined &&
        readTextFillRuns(
          node.components.text.doc,
          node.components.fills?.fills ?? [],
          addressed,
        ).some((run) => run.inherited)
      )
        return true;
      continue;
    }
    const range = resolveTextRange(reference, candidate.range);
    if (range.from < addressed.to && range.to > addressed.from) return true;
  }
  return false;
}

/** Read common effective ownership, rather than comparing ephemeral range handles. */
export function readTextFillSource(
  node: BaseNode,
  target: FillTarget,
  reference = node.components.text?.doc,
): ValueSource | undefined {
  const sources = node.components.valueSources?.sources ?? {};
  const text = node.components.text;
  if (text === undefined || reference === undefined)
    return sources[bindingTargetKey(target)];
  const defaults = node.components.fills?.fills ?? [];
  const runs = [
    ...readTextFillRuns(text.doc, defaults, target.range, reference),
  ];
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(text.doc));
  const scope =
    target.range === undefined
      ? { from: 0, to: doc.content.size }
      : resolveTextRange(reference, target.range);
  doc.nodesBetween(
    Math.min(scope.from, doc.content.size),
    Math.min(scope.to, doc.content.size),
    (part, pos) => {
      if (part.isTextblock && part.content.size === 0)
        runs.push({
          from: pos + 1,
          to: pos + 1,
          fills: defaults,
          inherited: true,
        });
    },
  );
  if (runs.length === 0)
    return sources[bindingTargetKey({ ...target, range: undefined })];
  const candidates = Object.entries(sources).flatMap(([key, source]) => {
    try {
      const address = parseBindingTargetKey(key);
      return address.kind === 'fill' && address.field === target.field
        ? [
            {
              address,
              source,
              range:
                address.range === undefined
                  ? undefined
                  : resolveTextRange(reference, address.range),
            },
          ]
        : [];
    } catch {
      return [];
    }
  });
  const fillForRun = (run: TextFillRun) =>
    run.fills.find((fill) => fill.referenceId === target.fillKey) ??
    (target.itemIndex === undefined ? undefined : run.fills[target.itemIndex]);
  const stopIndex =
    target.stopId === undefined
      ? -1
      : (runs
          .flatMap((run) => {
            const fill = fillForRun(run);
            return fill ? [fill] : [];
          })
          .map((fill) =>
            fill.paint.type === 'solid' ||
            fill.paint.type === 'image' ||
            fill.paint.type === 'program'
              ? -1
              : fill.paint.stops.findIndex((stop) => stop.id === target.stopId),
          )
          .find((index) => index >= 0) ?? -1);
  let common: ValueSource | undefined;
  let initialized = false;
  for (const run of runs) {
    const fill = fillForRun(run);
    if (fill === undefined) return undefined;
    const stopId =
      target.stopId !== undefined &&
      fill.paint.type !== 'solid' &&
      fill.paint.type !== 'image' &&
      fill.paint.type !== 'program'
        ? (fill.paint.stops.find((stop) => stop.id === target.stopId)?.id ??
          fill.paint.stops[stopIndex]?.id)
        : target.stopId;
    if (target.stopId !== undefined && stopId === undefined) return undefined;
    const matching = candidates.filter(
      ({ address }) =>
        address.fillKey === (fill.referenceId ?? target.fillKey) &&
        address.stopId === stopId,
    );
    const boundaries = [
      ...new Set([
        run.from,
        run.to,
        ...matching.flatMap(({ range }) =>
          range === undefined
            ? []
            : [Math.max(run.from, range.from), Math.min(run.to, range.to)],
        ),
      ]),
    ]
      .filter((pos) => pos >= run.from && pos <= run.to)
      .sort((a, b) => a - b);
    if (boundaries.length === 1) boundaries.push(boundaries[0]!);
    for (let index = 1; index < boundaries.length; index++) {
      const from = boundaries[index - 1]!;
      const to = boundaries[index]!;
      const scoped = matching.find(
        ({ range }) =>
          range !== undefined && range.from <= from && range.to >= to,
      );
      const entry =
        scoped ??
        (run.inherited
          ? matching.find(({ range }) => range === undefined)
          : undefined);
      if (entry === undefined) return undefined;
      if (initialized && !sameValue(common, entry.source)) return undefined;
      common = entry.source;
      initialized = true;
    }
  }
  return common;
}

/** Preserve other fields' drivers when an explicit scope adopts common item identities. */
export function remapTextFillScopeSources(
  node: BaseNode,
  fills: readonly Fill[],
  editedTarget: FillTarget,
  reference: Y.XmlFragment,
): readonly { binding: FillTarget; source: ValueSource }[] {
  const text = node.components.text;
  if (text === undefined) return [];
  const editedIndex = fills.findIndex(
    (fill) => fill.referenceId === editedTarget.fillKey,
  );
  const writes = new Map<
    string,
    { binding: FillTarget; source: ValueSource }
  >();
  const candidates = Object.entries(
    node.components.valueSources?.sources ?? {},
  ).flatMap(([key, source]) => {
    try {
      const binding = parseBindingTargetKey(key);
      return binding.kind === 'fill'
        ? [
            {
              binding,
              source,
              range:
                binding.range === undefined
                  ? undefined
                  : resolveTextRange(reference, binding.range),
            },
          ]
        : [];
    } catch {
      return [];
    }
  });
  for (const run of readTextFillRuns(
    text.doc,
    node.components.fills?.fills ?? [],
    editedTarget.range,
    reference,
  )) {
    run.fills.forEach((oldFill, itemIndex) => {
      const nextFill = fills[itemIndex];
      if (nextFill?.referenceId === undefined) return;
      for (const candidate of candidates) {
        const previous = candidate.binding;
        if (
          previous.fillKey !== oldFill.referenceId ||
          (candidate.range === undefined && !run.inherited)
        )
          continue;
        let stopId = previous.stopId;
        if (stopId !== undefined) {
          if (
            oldFill.paint.type === 'solid' ||
            oldFill.paint.type === 'image' ||
            oldFill.paint.type === 'program' ||
            nextFill.paint.type === 'solid' ||
            nextFill.paint.type === 'image' ||
            nextFill.paint.type === 'program'
          )
            continue;
          const stopIndex = oldFill.paint.stops.findIndex(
            (stop) => stop.id === stopId,
          );
          stopId = nextFill.paint.stops[stopIndex]?.id;
          if (stopId === undefined) continue;
        }
        if (
          itemIndex === editedIndex &&
          previous.field === editedTarget.field &&
          (editedTarget.stopId === undefined || stopId === editedTarget.stopId)
        )
          continue;
        const from = Math.max(run.from, candidate.range?.from ?? run.from);
        const to = Math.min(run.to, candidate.range?.to ?? run.to);
        if (from >= to) continue;
        const binding: FillTarget = {
          kind: 'fill',
          fillKey: nextFill.referenceId,
          itemIndex,
          field: previous.field,
          ...(stopId === undefined ? {} : { stopId }),
          range: captureTextRange(reference, { from, to }),
        };
        writes.set(bindingTargetKey(binding), {
          binding,
          source: candidate.source,
        });
      }
    });
  }
  return [...writes.values()];
}

/** The displayed slot can be owned by several independently anchored sources. */
export function textFillScopeSourceClears(
  node: BaseNode,
  target: FillTarget,
  reference: Y.XmlFragment,
): readonly FillTarget[] {
  const text = node.components.text;
  if (text === undefined) return [];
  const runs = readTextFillRuns(
    text.doc,
    node.components.fills?.fills ?? [],
    target.range,
    reference,
  );
  const keyedRun = runs.find((run) =>
    run.fills.some((fill) => fill.referenceId === target.fillKey),
  );
  const keyedIndex =
    keyedRun?.fills.findIndex((fill) => fill.referenceId === target.fillKey) ??
    -1;
  const itemIndex = keyedIndex >= 0 ? keyedIndex : (target.itemIndex ?? -1);
  const baseline =
    keyedRun?.fills[itemIndex] ??
    runs[0]?.fills[itemIndex] ??
    node.components.fills?.fills[itemIndex];
  const stopIndex =
    target.stopId === undefined ||
    baseline?.paint.type === 'solid' ||
    baseline?.paint.type === 'image' ||
    baseline?.paint.type === 'program'
      ? -1
      : (baseline?.paint.stops.findIndex((stop) => stop.id === target.stopId) ??
        -1);
  const addresses = Object.keys(
    node.components.valueSources?.sources ?? {},
  ).flatMap((key) => {
    try {
      const binding = parseBindingTargetKey(key);
      return binding.kind === 'fill' && binding.field === target.field
        ? [binding]
        : [];
    } catch {
      return [];
    }
  });
  const clears = new Map<string, FillTarget>();
  const addressForFill = (fill: Fill | undefined): FillTarget | undefined => {
    if (fill?.referenceId === undefined) return undefined;
    const stopId =
      target.stopId === undefined
        ? undefined
        : fill.paint.type === 'solid' ||
            fill.paint.type === 'image' ||
            fill.paint.type === 'program'
          ? undefined
          : (fill.paint.stops.find((stop) => stop.id === target.stopId)?.id ??
            fill.paint.stops[stopIndex]?.id);
    if (target.stopId !== undefined && stopId === undefined) return undefined;
    return {
      kind: 'fill',
      fillKey: fill.referenceId,
      itemIndex,
      field: target.field,
      ...(stopId === undefined ? {} : { stopId }),
    };
  };
  for (const run of runs) {
    const local = addressForFill(run.fills[itemIndex]);
    if (local === undefined) continue;
    for (const owner of addresses) {
      if (owner.fillKey !== local.fillKey || owner.stopId !== local.stopId)
        continue;
      if (
        owner.range === undefined &&
        (!run.inherited || target.range === undefined)
      )
        continue;
      const owned =
        owner.range === undefined
          ? run
          : resolveTextRange(reference, owner.range);
      const from = Math.max(run.from, owned.from);
      const to = Math.min(run.to, owned.to);
      if (from >= to) continue;
      const binding = {
        ...local,
        range: captureTextRange(reference, { from, to }),
      };
      clears.set(bindingTargetKey(binding), binding);
    }
  }
  if (target.range === undefined) {
    const local = addressForFill(node.components.fills?.fills[itemIndex]);
    if (
      local !== undefined &&
      addresses.some(
        (owner) =>
          owner.range === undefined &&
          owner.fillKey === local.fillKey &&
          owner.stopId === local.stopId,
      )
    )
      clears.set(bindingTargetKey(local), local);
  }
  return [...clears.values()];
}

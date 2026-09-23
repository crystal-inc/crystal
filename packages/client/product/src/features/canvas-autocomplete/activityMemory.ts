/** Bounded, descriptive evidence for this page in the current editor session. */
export interface CanvasWorkflowContext {
  readonly pageId: string;
  readonly recentActions: readonly CanvasAuthoredAction[];
  readonly feedback: readonly CanvasSuggestionFeedback[];
  readonly omittedActions: number;
  readonly omittedFeedback: number;
}

export interface CanvasElementActivity {
  readonly kind: 'created' | 'edited' | 'removed';
  readonly nodeId: string;
  readonly name: string;
  readonly changes: Readonly<
    Record<string, { before: unknown; after: unknown }>
  >;
}

export interface CanvasAuthoredAction {
  readonly order: number;
  readonly label: string;
  readonly selectedIds: readonly string[];
  readonly changes: readonly CanvasElementActivity[];
}

export interface CanvasFeedbackSuggestion {
  readonly id: string;
  readonly label: string;
  readonly targetIds: readonly string[];
  readonly property?: string;
  readonly before?: unknown;
  readonly after?: unknown;
}

export interface CanvasSuggestionFeedback {
  readonly order: number;
  readonly kind: 'accepted' | 'dismissed' | 'undone' | 'redone' | 'corrected';
  readonly suggestions: readonly CanvasFeedbackSuggestion[];
  readonly actionOrder?: number;
  readonly acceptanceOrder?: number;
  readonly corrections?: readonly {
    nodeId: string;
    property: string;
    before: unknown;
    after: unknown;
  }[];
}

interface AcceptedProperty {
  readonly acceptanceOrder: number;
  readonly expected: string;
  readonly suggestion: CanvasFeedbackSuggestion;
}

const MAX_BYTES = 8192;
const valueKey = (value: unknown) => JSON.stringify(value ?? null);
const propertyKey = (nodeId: string, property: string) =>
  JSON.stringify([nodeId, property]);
function compact(value: unknown): unknown {
  const serialized = valueKey(value);
  return serialized.length > 320
    ? { truncated: true, preview: serialized.slice(0, 240) }
    : JSON.parse(serialized);
}

/** No persistence, action filtering, inferred rejection or global preference learning. */
export function createCanvasActivityMemory(pageId: string) {
  let order = 0;
  let omittedActions = 0;
  let omittedFeedback = 0;
  const recentActions: CanvasAuthoredAction[] = [];
  const feedback: CanvasSuggestionFeedback[] = [];
  const historyItems = new Map<
    object,
    {
      order: number;
      kind: 'action' | 'acceptance';
      suggestions: readonly CanvasFeedbackSuggestion[];
      acceptedProperties: ReadonlyMap<string, AcceptedProperty>;
    }
  >();
  const acceptedProperties = new Map<string, AcceptedProperty>();
  const snapshot = (): CanvasWorkflowContext => ({
    pageId,
    recentActions: [...recentActions],
    feedback: [...feedback],
    omittedActions,
    omittedFeedback,
  });
  const trim = () => {
    while (recentActions.length > 12) {
      recentActions.shift();
      omittedActions++;
    }
    while (feedback.length > 16) {
      feedback.shift();
      omittedFeedback++;
    }
    while (
      recentActions.length + feedback.length > 0 &&
      new TextEncoder().encode(JSON.stringify(snapshot())).length > MAX_BYTES
    ) {
      if (
        (recentActions[0]?.order ?? Infinity) < (feedback[0]?.order ?? Infinity)
      ) {
        recentActions.shift();
        omittedActions++;
      } else {
        feedback.shift();
        omittedFeedback++;
      }
    }
    const retained = new Set(
      [...recentActions, ...feedback].map((entry) => entry.order),
    );
    for (const [identity, event] of historyItems)
      if (!retained.has(event.order)) historyItems.delete(identity);
    for (const [key, accepted] of acceptedProperties)
      if (!retained.has(accepted.acceptanceOrder))
        acceptedProperties.delete(key);
  };
  return {
    snapshot,
    recordAction(
      label: string,
      selectedIds: readonly string[],
      changes: readonly CanvasElementActivity[],
      historyIdentity?: object,
    ) {
      if (!changes.length) return;
      const actionOrder = ++order;
      recentActions.push({
        order: actionOrder,
        label: label.slice(0, 120),
        selectedIds: selectedIds.slice(0, 16),
        changes: changes.slice(0, 16).map((change) => ({
          ...change,
          name: change.name.slice(0, 80),
          changes: Object.fromEntries(
            Object.entries(change.changes)
              .slice(0, 18)
              .map(([property, values]) => [
                property,
                {
                  before: compact(values.before),
                  after: compact(values.after),
                },
              ]),
          ),
        })),
      });
      if (historyIdentity)
        historyItems.set(historyIdentity, {
          order: actionOrder,
          kind: 'action',
          suggestions: [],
          acceptedProperties: new Map(),
        });
      for (const change of changes) {
        for (const [property, values] of Object.entries(change.changes)) {
          const key = propertyKey(change.nodeId, property);
          const accepted = acceptedProperties.get(key);
          if (!accepted) continue;
          acceptedProperties.delete(key);
          if (
            change.kind !== 'edited' ||
            valueKey(values.before) !== accepted.expected ||
            valueKey(values.after) === accepted.expected
          )
            continue;
          feedback.push({
            order: ++order,
            kind: 'corrected',
            actionOrder,
            acceptanceOrder: accepted.acceptanceOrder,
            suggestions: [accepted.suggestion],
            corrections: [
              {
                nodeId: change.nodeId,
                property,
                before: compact(values.before),
                after: compact(values.after),
              },
            ],
          });
        }
      }
      trim();
    },
    recordFeedback(
      kind: 'accepted' | 'dismissed',
      suggestions: readonly CanvasFeedbackSuggestion[],
      historyIdentity?: object,
      acceptedChanges: readonly CanvasElementActivity[] = [],
    ) {
      if (!suggestions.length) return;
      const eventOrder = ++order;
      const summaries = suggestions.slice(0, 8).map((suggestion) => ({
        id: suggestion.id.slice(0, 120),
        label: suggestion.label.slice(0, 120),
        targetIds: suggestion.targetIds.slice(0, 16),
        ...(suggestion.property
          ? {
              property: suggestion.property,
              before: compact(suggestion.before),
              after: compact(suggestion.after),
            }
          : {}),
      }));
      feedback.push({ order: eventOrder, kind, suggestions: summaries });
      if (kind === 'accepted') {
        const accepted = new Map<string, AcceptedProperty>();
        for (const suggestion of summaries) {
          for (const change of acceptedChanges) {
            if (
              !suggestion.targetIds.includes(change.nodeId) ||
              !suggestion.property
            )
              continue;
            const values = change.changes[suggestion.property];
            if (!values || valueKey(values.after).length > 1024) continue;
            accepted.set(propertyKey(change.nodeId, suggestion.property), {
              acceptanceOrder: eventOrder,
              expected: valueKey(values.after),
              suggestion,
            });
          }
        }
        for (const [key, value] of accepted) acceptedProperties.set(key, value);
        if (historyIdentity)
          historyItems.set(historyIdentity, {
            order: eventOrder,
            kind: 'acceptance',
            suggestions: summaries,
            acceptedProperties: accepted,
          });
      }
      trim();
    },
    recordUndo(historyIdentity: object, redoIdentity?: object) {
      const undone = historyItems.get(historyIdentity);
      if (!undone) return;
      historyItems.delete(historyIdentity);
      if (redoIdentity) historyItems.set(redoIdentity, undone);
      feedback.push({
        order: ++order,
        kind: 'undone',
        suggestions: undone.suggestions,
        ...(undone.kind === 'action'
          ? { actionOrder: undone.order }
          : { acceptanceOrder: undone.order }),
      });
      for (const [key, accepted] of acceptedProperties)
        if (accepted.acceptanceOrder === undone.order)
          acceptedProperties.delete(key);
      trim();
    },
    recordRedo(historyIdentity: object, undoIdentity?: object) {
      const restored = historyItems.get(historyIdentity);
      if (!restored) return;
      historyItems.delete(historyIdentity);
      if (undoIdentity) historyItems.set(undoIdentity, restored);
      feedback.push({
        order: ++order,
        kind: 'redone',
        suggestions: restored.suggestions,
        ...(restored.kind === 'action'
          ? { actionOrder: restored.order }
          : { acceptanceOrder: restored.order }),
      });
      for (const [key, accepted] of restored.acceptedProperties)
        acceptedProperties.set(key, accepted);
      trim();
    },
  };
}

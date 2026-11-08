import type {
  ANALYTICS_FEATURES,
  AgentTurnFailureCode,
  AnalyticsData,
} from '@repo/api-contracts';
import { canCollectProduct, trackProduct } from './productAnalytics';

/**
 * Observers product code calls at a point it already reaches. Each one only records: it never
 * throws, awaits or changes what the caller does, and without permission it does nothing.
 */
export function observeProduct(data: AnalyticsData): void {
  try {
    trackProduct(data);
  } catch {
    /* Telemetry must not reach a product operation. */
  }
}

type Feature = (typeof ANALYTICS_FEATURES)[number];
const usedFeatures = new Set<Feature>();

/** A feature's first use in this app session: adoption, without counting every click. */
export function observeFeature(feature: Feature): void {
  if (usedFeatures.has(feature)) return;
  usedFeatures.add(feature);
  observeProduct({ type: 'feature.used', feature });
}

type Engine = 'crystal' | 'device';
type TurnTerminal = 'succeeded' | 'failed' | 'cancelled' | 'paused';

/** Turns sent from this app session, until they end. Bounded: an unanswered turn is forgotten. */
const sentTurns = new Map<
  string,
  {
    engine: Engine;
    model?: string;
    startedAt: number;
    toolCalls: number;
    toolFailures: number;
    /** Tool calls already counted: a reconnected stream may replay them. */
    seenToolCalls: Set<string>;
  }
>();
const MAX_TOOL_CALLS_PER_TURN = 1024;
const MAX_SENT_TURNS = 64;
const MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,79}$/;
const SLUG = /^[a-z][a-z0-9_.-]{0,63}$/;

/** A turn this session sent. Only these are reported, so a replayed history counts nothing. */
export function observeAgentTurnSent(
  turnId: string,
  engine: Engine,
  model: string | undefined,
): void {
  try {
    if (sentTurns.has(turnId)) return;
    if (sentTurns.size >= MAX_SENT_TURNS)
      sentTurns.delete(sentTurns.keys().next().value!);
    const safeModel = model && MODEL_ID.test(model) ? model : undefined;
    sentTurns.set(turnId, {
      engine,
      ...(safeModel ? { model: safeModel } : {}),
      startedAt: performance.now(),
      toolCalls: 0,
      toolFailures: 0,
      seenToolCalls: new Set(),
    });
    observeProduct({
      type: 'agent.turn',
      status: 'started',
      engine,
      ...(safeModel ? { model: safeModel } : {}),
    });
  } catch {
    /* Telemetry must not reach a product operation. */
  }
}

/** A turn's end, as the event stream already reports it. Counted once, for sent turns only. */
export function observeAgentTurnEnded(
  turnId: string,
  kind: string,
  failure?: AgentTurnFailureCode,
): void {
  try {
    const status: TurnTerminal | undefined =
      kind === 'turn.completed'
        ? 'succeeded'
        : kind === 'turn.failed'
          ? 'failed'
          : kind === 'turn.cancelled'
            ? 'cancelled'
            : kind === 'turn.paused'
              ? 'paused'
              : undefined;
    const turn = status ? sentTurns.get(turnId) : undefined;
    if (!status || !turn) return;
    sentTurns.delete(turnId);
    observeProduct({
      type: 'agent.turn',
      status,
      engine: turn.engine,
      ...(turn.model ? { model: turn.model } : {}),
      ...(status === 'failed' && failure ? { failure } : {}),
      durationMs: Math.min(
        86_400_000,
        Math.max(0, Math.round(performance.now() - turn.startedAt)),
      ),
      toolCalls: turn.toolCalls,
      toolFailures: turn.toolFailures,
    });
  } catch {
    /* Telemetry must not reach a product operation. */
  }
}

/** A tool call of a sent turn finished; a failure is also reported on its own, by name and code. */
export function observeAgentToolEnded(
  turnId: string,
  toolCallId: string,
  kind: string,
  tool: string,
  code?: string,
): void {
  try {
    const turn = sentTurns.get(turnId);
    if (
      !turn ||
      (kind !== 'tool.completed' && kind !== 'tool.failed') ||
      turn.seenToolCalls.has(toolCallId) ||
      turn.seenToolCalls.size >= MAX_TOOL_CALLS_PER_TURN
    )
      return;
    turn.seenToolCalls.add(toolCallId);
    turn.toolCalls += 1;
    if (kind !== 'tool.failed') return;
    turn.toolFailures += 1;
    if (SLUG.test(tool) && code && SLUG.test(code))
      observeProduct({
        type: 'agent.tool',
        status: 'failed',
        engine: turn.engine,
        tool,
        code,
      });
  } catch {
    /* Telemetry must not reach a product operation. */
  }
}

/** What a document size measurement reads: its pages, and the nodes of pages already loaded. */
interface MeasurableDocument {
  getPages(): readonly {
    readonly isSceneGraphLoaded: boolean;
    readonly sceneGraph: { getAllNodes(): ReadonlyMap<string, unknown> };
  }[];
}

const MAX_COUNT = 10_000_000;

/**
 * A just-opened document's size, measured once when the browser is idle so opening it costs
 * nothing. Only pages already loaded are counted: measuring never loads a lazy page.
 */
export function observeDocumentSize(doc: MeasurableDocument): void {
  try {
    if (!canCollectProduct()) return;
  } catch {
    return;
  }
  const measure = () => {
    try {
      const pages = doc.getPages();
      let measuredPages = 0;
      let nodes = 0;
      let maxPageNodes = 0;
      for (const page of pages) {
        if (!page.isSceneGraphLoaded) continue;
        const size = page.sceneGraph.getAllNodes().size;
        measuredPages += 1;
        nodes += size;
        maxPageNodes = Math.max(maxPageNodes, size);
      }
      observeProduct({
        type: 'document.size',
        pages: Math.min(pages.length, MAX_COUNT),
        measuredPages: Math.min(measuredPages, MAX_COUNT),
        nodes: Math.min(nodes, MAX_COUNT),
        maxPageNodes: Math.min(maxPageNodes, MAX_COUNT),
      });
    } catch {
      /* A closed document, or anything else: telemetry must not reach the editor. */
    }
  };
  try {
    if (typeof requestIdleCallback === 'function')
      requestIdleCallback(measure, { timeout: 10_000 });
    else setTimeout(measure, 2_000);
  } catch {
    /* Telemetry must not reach the editor. */
  }
}

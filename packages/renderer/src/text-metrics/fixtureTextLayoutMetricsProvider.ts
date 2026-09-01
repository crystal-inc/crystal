import type {
  TextLayoutMetrics,
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from "./types";

/**
 * Deterministic test double for {@link TextLayoutMetricsProvider}. Keyed by
 * `nodeId:revision` — a test registers the exact result it wants measured for
 * one node at one revision, and `measureText` returns exactly that.
 *
 * It never estimates. An unregistered `nodeId:revision` throws rather than
 * returning a default or a computed guess — a fabricated metric would be a
 * number nobody asked for and nothing downstream could attribute.
 */
export class FixtureTextLayoutMetricsProvider implements TextLayoutMetricsProvider {
  /** Every request this provider has seen, in call order. */
  readonly requests: TextLayoutMetricsRequest[] = [];
  private readonly results = new Map<string, TextLayoutMetrics>();

  /** Register the exact metrics to return for `nodeId` at `revision`. */
  register(nodeId: string, revision: number, metrics: TextLayoutMetrics): void {
    this.results.set(`${nodeId}:${revision}`, metrics);
  }

  measureText(request: TextLayoutMetricsRequest): TextLayoutMetrics {
    this.requests.push(request);
    const result = this.results.get(`${request.nodeId}:${request.revision}`);
    if (!result) {
      throw new Error(
        `Missing text metrics fixture for ${request.nodeId}:${request.revision}`,
      );
    }
    return result;
  }
}

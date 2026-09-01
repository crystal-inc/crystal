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
  private readonly fontIds = new Map<string, number>();

  /** Register the exact metrics to return for `nodeId` at `revision`. */
  register(nodeId: string, revision: number, metrics: TextLayoutMetrics): void {
    this.results.set(`${nodeId}:${revision}`, metrics);
  }

  /**
   * Deterministic per-instance interning, keyed by first appearance. This
   * fixture never decodes `document` to resolve a real font, so any stable
   * numbering satisfies its contract — what matters is that a test builds its
   * request with THIS method, per {@link TextLayoutMetricsProvider}'s seam.
   *
   * Declared as an arrow field, not a prototype method: `createTextLayoutMetricsRequest`'s
   * `internFont` parameter is meant to be passed as a bare value
   * (`internFont: provider.internFont`) rather than always called as `provider.internFont(...)`,
   * and a prototype method detached from its instance loses `this`.
   */
  internFont = (family: string, weight: number, italic: boolean): number => {
    const key = `${family} ${weight} ${italic}`;
    let id = this.fontIds.get(key);
    if (id === undefined) {
      id = this.fontIds.size;
      this.fontIds.set(key, id);
    }
    return id;
  };

  measureText = (request: TextLayoutMetricsRequest): TextLayoutMetrics => {
    this.requests.push(request);
    const result = this.results.get(`${request.nodeId}:${request.revision}`);
    if (!result) {
      throw new Error(
        `Missing text metrics fixture for ${request.nodeId}:${request.revision}`,
      );
    }
    return result;
  };
}

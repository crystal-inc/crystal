import type {
  TextLayoutMetrics,
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from '../../src/text-metrics/types';

/** Deterministic test double keyed by `nodeId:revision`. */
export class FixtureTextLayoutMetricsProvider implements TextLayoutMetricsProvider {
  readonly requests: TextLayoutMetricsRequest[] = [];
  private readonly results = new Map<string, TextLayoutMetrics>();
  private readonly fontIds = new Map<string, number>();

  register(nodeId: string, revision: number, metrics: TextLayoutMetrics): void {
    this.results.set(`${nodeId}:${revision}`, metrics);
  }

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

import type {
  ResourceBudgetObservation,
  ResourceBudgetPort,
} from '@repo/renderer';
import { createCacheScope } from '@repo/shared';
// Lifetime fence, not a debounce or performance policy. The webview time origin
// keeps a reloaded client newer than its still-live main RenderState.
let nextGeneration = Math.ceil(performance.timeOrigin * 1000);
const fields = [
  'revision',
  'referenceTargetBytes',
  'representableMinimumBytes',
  'configuredTargetBytes',
  'cacheLimitBytes',
  'tilePoolBytes',
  'cpuDecodedLimitBytes',
  'retainedTextLimitBytes',
  'contextBudgetedBytes',
  'contextPurgeableBytes',
  'externalEffectBytes',
  'cpuEncodedBytesEstimate',
  'cpuRgbaBytesEstimate',
] as const;
function decode(value: unknown): ResourceBudgetObservation {
  if (value === null || typeof value !== 'object')
    throw new Error('Invalid resource observation');
  const wire = value as Record<string, unknown>;
  if (
    typeof wire.hostInstance !== 'string' ||
    !wire.hostInstance ||
    fields.some(
      (field) =>
        typeof wire[field] !== 'number' ||
        !Number.isSafeInteger(wire[field]) ||
        (wire[field] as number) < 0,
    ) ||
    [
      'deviceResidentBytes',
      'pinnedBytes',
      'inFlightBytes',
      'reclaimedBytes',
      'gpuCompleted',
    ].some((field) => wire[field] !== null)
  )
    throw new Error('Invalid resource observation');
  return wire as unknown as ResourceBudgetObservation;
}
export function createNativeResourceBudget(
  invoke: (command: string, args?: unknown) => Promise<unknown>,
  isAlive: () => boolean,
  beforeBarrier: () => void,
  invalidateDerivedReads: () => void,
  isVisible: () => boolean,
): { port: ResourceBudgetPort; dispose(): void } {
  const ownerGeneration = ++nextGeneration;
  const scope = createCacheScope();
  // Owner-qualified initialization snapshot; clear/dispose rejects stale async fills.
  const initial = scope.slot<ResourceBudgetObservation | null>(null);
  let claiming: Promise<ResourceBudgetObservation> | null = null;
  let disposed = false;
  const check = () => {
    if (disposed || !isAlive()) throw new Error('Resource owner closed');
  };
  const claim = (): Promise<ResourceBudgetObservation> => {
    check();
    if (initial.current) return Promise.resolve(initial.current);
    if (claiming) return claiming;
    const token = scope.capture();
    beforeBarrier();
    claiming = invoke('claim_canvas_resource_budget', { ownerGeneration })
      .then((value) => {
        check();
        if (!scope.isCurrent(token)) throw new Error('Resource owner closed');
        const observed = decode(value);
        initial.current = observed;
        return observed;
      })
      .finally(() => {
        claiming = null;
      });
    return claiming;
  };
  return {
    port: {
      async read() {
        const observed = await claim();
        check();
        beforeBarrier();
        const result = decode(
          await invoke('read_canvas_resource_budget', { ownerGeneration }),
        );
        check();
        if (result.hostInstance !== observed.hostInstance)
          throw new Error('Resource owner replaced');
        return result;
      },
      async apply(intent) {
        const observed = await claim();
        check();
        if (
          !Number.isSafeInteger(intent.revision) ||
          intent.revision <= 0 ||
          !Number.isSafeInteger(intent.targetBytes) ||
          intent.targetBytes < observed.representableMinimumBytes
        )
          throw new Error('Invalid resource quota');
        beforeBarrier();
        const result = decode(
          await invoke('set_canvas_resource_budget', {
            ownerGeneration,
            ...intent,
          }),
        );
        check();
        if (
          result.hostInstance !== observed.hostInstance ||
          result.revision !== intent.revision ||
          result.configuredTargetBytes !== intent.targetBytes
        )
          throw new Error('Stale resource quota receipt');
        return {
          revision: result.revision,
          hostInstance: result.hostInstance,
          observation: result,
        };
      },
      async discardDerived() {
        check();
        if (isVisible()) return;
        const observed = await claim();
        check();
        // Visibility can change while owner acquisition or preceding I/O is pending.
        if (isVisible()) return;
        beforeBarrier();
        // Invalidate BEFORE await: no pending text snapshot may refill the old derived cache.
        invalidateDerivedReads();
        const result = decode(
          await invoke('discard_canvas_derived_resources', { ownerGeneration }),
        );
        check();
        if (result.hostInstance !== observed.hostInstance)
          throw new Error('Resource owner replaced');
      },
    },
    dispose() {
      disposed = true;
      scope.dispose();
    },
  };
}

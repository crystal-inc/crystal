/**
 * Lossy-import reporting for the `.fig` importer.
 *
 * A `.fig` file can carry features the engine can't represent (unsupported layer
 * types, blend modes, effect types, emoji paints, substituted fonts, …). Instead
 * of dropping them SILENTLY, every drop site records an `ImportWarning` through
 * the collector threaded down the conversion. Collection import controls surface
 * the collected warnings in an amber summary and gate navigation behind an
 * explicit "Open workspace" click — the same lossy-report pattern web-import
 * established.
 *
 * The struct is a superset of web-import's plain `string[]`: it carries the
 * originating engine `nodeId` (when known) and a short `feature` label so the UI
 * can group / filter later. The UI renders `reason` as the human-readable line.
 */
export interface ImportWarning {
  /** Engine node id this loss is attached to, when the node still exists. */
  nodeId?: string;
  /** Short designer-facing feature name, e.g. 'Blend mode', 'Effect', 'Layer type'. */
  feature: string;
  /** One-line, human-readable explanation of what was dropped or changed. */
  reason: string;
}

/** Record one fidelity loss. `nodeId` is optional (a fully-skipped node has none). */
export type PushWarning = (
  feature: string,
  reason: string,
  nodeId?: string,
) => void;

export interface WarningCollector {
  /** The accumulated warnings — mutated as `push` is called during conversion. */
  readonly warnings: ImportWarning[];
  readonly push: PushWarning;
}

export function createWarningCollector(): WarningCollector {
  const warnings: ImportWarning[] = [];
  const push: PushWarning = (feature, reason, nodeId) => {
    warnings.push(
      nodeId === undefined ? { feature, reason } : { nodeId, feature, reason },
    );
  };
  return { warnings, push };
}

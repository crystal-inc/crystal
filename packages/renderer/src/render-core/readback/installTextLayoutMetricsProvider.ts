/**
 * Register the CANONICAL text-sizing authority for Scene Geometry, against a
 * serializer's font-id space (CRY-165, ruling R10).
 *
 * Same lifecycle and same owner as {@link installTextLayoutSource}: the
 * render-core graph binding calls this whenever it binds a graph — a fresh
 * serializer means a fresh id space, so the provider must be rebuilt with it —
 * and clears it on destroy. One install site, one teardown site.
 *
 * The font ids matter more than they look. A span inside the request references
 * its face by an opaque number, and the only numbering render-core can resolve
 * is the one `DeltaSerializerV2` assigned when it registered the bytes. Binding
 * the provider to THIS serializer's `resolveFontId` is what makes the request's
 * ids the receiving core's ids; a provider built with any other numbering would
 * measure the wrong faces while looking perfectly healthy.
 *
 * A host with no synchronous measurement (an IPC host, or one built before this
 * export existed) leaves the seam CLEARED rather than installing something that
 * answers late. Scene Geometry then writes no text box at all — see
 * `activeTextLayoutMetricsProvider`.
 */
import {
  setActiveTextLayoutMetricsProvider,
} from '../../text-metrics/activeTextLayoutMetricsProvider';
import type { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import { recordTextLayoutMetricsBinding } from './textLayoutSeamBinding';
import { createTextLayoutMetricsChannel } from './TextLayoutMetricsChannel';

export function installTextLayoutMetricsProvider(
  core: RenderCoreHost | null,
  serializer: DeltaSerializerV2,
): void {
  const transport = core?.textLayoutMetrics;
  if (!core || !transport) {
    setActiveTextLayoutMetricsProvider(null);
    recordTextLayoutMetricsBinding(null);
    return;
  }
  setActiveTextLayoutMetricsProvider(
    createTextLayoutMetricsChannel(
      (document, boxWidth, boxHeight, revision) =>
        transport(document, boxWidth, boxHeight, revision),
      (family, weight, italic) =>
        serializer.resolveFontId(family, weight, italic),
    ),
  );
  recordTextLayoutMetricsBinding({ core, serializer });
}

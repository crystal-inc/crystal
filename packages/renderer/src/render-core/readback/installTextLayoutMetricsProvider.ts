/**
 * Register Scene Geometry's text-sizing provider against a serializer's
 * font-id space.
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
 * A host with no synchronous measurement leaves the seam cleared rather than
 * installing an asynchronous substitute.
 */
import { setActiveTextLayoutMetricsProvider } from '../../text-metrics/activeTextLayoutMetricsProvider';
import type { TextLayoutMetricsProvider } from '../../text-metrics/types';
import type { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import { createTextLayoutMetricsChannel } from './TextLayoutMetricsChannel';

export function installTextLayoutMetricsProvider(
  core: RenderCoreHost | null,
  serializer: DeltaSerializerV2,
  publish = true,
): TextLayoutMetricsProvider | null {
  const transport = core?.textLayoutMetrics;
  if (!core || !transport) {
    if (publish) setActiveTextLayoutMetricsProvider(null);
    return null;
  }
  const provider = createTextLayoutMetricsChannel(
    transport,
    (family, weight, italic) =>
      serializer.resolveFontId(family, weight, italic),
  );
  if (publish) setActiveTextLayoutMetricsProvider(provider);
  return provider;
}

/**
 * Register Scene Geometry's text-sizing provider against a font-id space.
 *
 * The render-core graph binding calls this once per render-core it is bound to
 * — not per page: the font numbering is the binding's (`WireFontIds`), shared by
 * every page's serializer, so the provider and the measurements cached against
 * it survive a page switch. It is cleared on destroy. One install site, one
 * teardown site.
 *
 * The font ids matter more than they look. A span inside the request references
 * its face by an opaque number, and the only numbering render-core can resolve
 * is the one its faces were registered under. Building the provider over THAT
 * numbering is what makes the request's ids the receiving core's ids; a provider
 * built with any other numbering would measure the wrong faces while looking
 * perfectly healthy.
 *
 * A host with no synchronous measurement leaves the seam cleared rather than
 * installing an asynchronous substitute.
 */
import { setActiveTextLayoutMetricsProvider } from '../../text-metrics/activeTextLayoutMetricsProvider';
import type { TextLayoutMetricsProvider } from '../../text-metrics/types';
import type { RenderCoreHost } from '../RenderCoreHost';
import { createTextLayoutMetricsChannel } from './TextLayoutMetricsChannel';

export function installTextLayoutMetricsProvider(
  core: RenderCoreHost | null,
  fonts: {
    resolveFontId(family: string, weight: number, italic: boolean): number;
    readFontIds?(): ReadonlyMap<string, number>;
  },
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
      fonts.resolveFontId(family, weight, italic),
  );
  if (fonts.readFontIds) core.bindTextLayoutMetricsProvider?.(provider, fonts.readFontIds);
  if (publish) setActiveTextLayoutMetricsProvider(provider);
  return provider;
}

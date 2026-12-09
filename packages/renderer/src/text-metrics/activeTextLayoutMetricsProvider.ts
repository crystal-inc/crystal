/**
 * The ACTIVE {@link TextLayoutMetricsProvider} seam — how Scene Geometry
 * reaches the canonical measurement when nobody handed it an explicit
 * {@link GeometryProjectionEnvironment}.
 *
 * The editor canvas builds `new SceneGeometrySystem()` with no environment at
 * all, which is exactly how the estimator reached users. Rather than thread a
 * provider through the product's composition root, the render-core binding
 * REGISTERS one here on init and clears it on destroy — the same module-level
 * lifecycle `activeTextLayoutSource` already has, installed from the same
 * place, so there is one owner rather than two.
 *
 * **No provider means NO GEOMETRY, never an estimate.** A stage that finds
 * nothing registered skips the node entirely: its box keeps whatever it
 * already had. That is deliberate. Before a host connects there is no painted
 * canvas either, so there is nothing for a guessed box to be consistent with —
 * and a wrong box that looks plausible is worse than a box that has not moved
 * yet, because Scene Geometry can skip a commit but cannot un-commit a lie.
 */
import type { TextLayoutMetricsProvider } from './types';

let activeProvider: TextLayoutMetricsProvider | null = null;

/**
 * Register the active provider (the render-core graph binding does this when it
 * binds a graph). Pass `null` to clear it on destroy. Idempotent.
 */
export function setActiveTextLayoutMetricsProvider(
  provider: TextLayoutMetricsProvider | null,
): void {
  activeProvider = provider;
}

/** The currently registered provider, or `null` when none is attached. */
export function getActiveTextLayoutMetricsProvider(): TextLayoutMetricsProvider | null {
  return activeProvider;
}

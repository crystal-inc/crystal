import type { ProfilerFrame } from '../profilerReducers';

/** The raw counters line — tiles, save_layers, rebakes, walk, reindex, VRAM, mode. */
export function CountersStrip({
  frame,
  phantomEnabled,
  phantomPixels,
}: {
  frame: ProfilerFrame;
  /** Whether the phantom-pixel probe toggle is ON (distinct from "this frame ran it"). */
  phantomEnabled: boolean;
  /** Sticky last CHECKED phantom-pixel count; `null` = enabled but not measured yet. */
  phantomPixels: number | null;
}) {
  const s = frame.snapshot;
  const mib = (b: number): string => (b / 1_048_576).toFixed(1);
  return (
    <section className='grid grid-cols-2 gap-x-3 gap-y-0.5 border-t border-border pt-2 text-caption text-foreground-muted'>
      <span>reraster: {s.tilesRerastered}</span>
      <span>save_layers: {s.saveLayers}</span>
      <span>fx_rebake: {s.effectRebakes}</span>
      <span>inst_rebake: {s.instanceRebakes}</span>
      <span>walk: {s.paintWalkNodes}</span>
      <span>reindex: {s.reindexActive ? 'on' : 'off'}</span>
      <span>frame: {s.frameType === 0 ? 'Full' : 'Partial'}</span>
      <span>
        vram: {mib(s.vramResourceBytes)} MiB ({s.vramResourceCount})
      </span>
      <span>fx-nodes: {s.effectNodeCount}</span>
      <span>
        tiles: {mib(s.vramTileEst)} · img: {mib(s.vramImageEst)}
      </span>
      <span>
        var-snap: {mib(s.vramInstanceEst)} ({s.snapshotVariantCount})
      </span>
      <span>resid: {mib(s.vramTextAtlasResidual)}</span>
      <span>
        ghosts: {s.staleTilesBlitted}/{s.tilesBlitted} blit · {s.ghostsPruned}{' '}
        pruned
      </span>
      <span>
        scale: live {s.liveScaleMilli} / bake {s.bakeScaleMilli}
      </span>
      <span
        className={
          s.staleContentTiles > 0
            ? 'col-span-2 font-semibold text-red-400'
            : 'col-span-2'
        }
      >
        {s.staleContentTiles > 0 ? '⚠ ' : ''}trail (stale content):{' '}
        {s.staleContentTiles}/{s.visibleCachedTiles} tiles
      </span>
      <span
        className={
          phantomEnabled && phantomPixels && phantomPixels > 0
            ? 'col-span-2 font-semibold text-red-400'
            : 'col-span-2'
        }
      >
        {!phantomEnabled
          ? 'phantom: off (enable “phantom check”)'
          : phantomPixels === null
            ? 'phantom: measuring… (idle a frame)'
            : `${phantomPixels > 0 ? '⚠ ' : ''}phantom px: ${phantomPixels.toLocaleString()} (sync tiles)`}
      </span>
    </section>
  );
}

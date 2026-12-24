import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { Download } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { VIDEO_FPS_OPTIONS } from '@/features/editor/core/operations/export/video/runVideoExport';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { useVideoExport } from '../hooks/useVideoExport';
import { useExportMotion } from '../hooks/useExportMotion';
import { VideoEncodeProbe } from './VideoEncodeProbe';

const FPS_OPTIONS = VIDEO_FPS_OPTIONS.map((fps) => ({
  value: String(fps),
  label: `${fps} fps`,
}));

const BUTTON_CLASS =
  'flex h-control w-full min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-control text-foreground transition-colors enabled:cursor-pointer enabled:hover:bg-surface-hover disabled:opacity-50';

/**
 * Duration, frame rate and scale for an MP4 of the selected node, with one
 * button that exports it and turns into Cancel (with progress) while it runs.
 * Presentational: all state and the export itself come from `useVideoExport`.
 */
export function VideoExportControl({
  video,
}: {
  video: ReturnType<typeof useVideoExport>;
}) {
  if (!video.available) return null;
  const { size, probeKey } = video;
  return (
    <Properties.Stack>
      {probeKey && size && (
        <VideoEncodeProbe
          key={probeKey}
          probeKey={probeKey}
          width={size.width}
          height={size.height}
          fps={video.fps}
          onResult={video.reportSupport}
        />
      )}
      <Properties.Field>
        <div className='flex min-w-0 gap-2'>
          <PropertyInput
            ariaLabel='Duration'
            value={video.durationS}
            precision={1}
            suffix='s'
            min={0.5}
            max={60}
            step={0.5}
            readOnly={video.running}
            onChange={video.setDurationS}
            className='w-[72px] shrink-0'
          />
          <PropertyInput
            ariaLabel='Video scale'
            value={video.scale}
            precision={2}
            suffix='×'
            min={0.25}
            max={4}
            step={0.25}
            readOnly={video.running}
            onChange={video.setScale}
            className='w-[60px] shrink-0'
          />
          <Select
            aria-label='Frame rate'
            value={String(video.fps)}
            onChange={(v) => video.setFps(Number(v))}
            disabled={video.running}
            options={FPS_OPTIONS}
            className='min-w-0 flex-1'
          />
        </div>
      </Properties.Field>
      {video.blocked && (
        <InlineNotice severity='warning'>{video.blocked}</InlineNotice>
      )}
      {video.failure && (
        <InlineNotice severity='error'>{video.failure}</InlineNotice>
      )}
      {video.running && video.progress && (
        <div
          role='progressbar'
          aria-label='Video export progress'
          aria-valuemin={0}
          aria-valuemax={video.progress.total}
          aria-valuenow={video.progress.done}
          className='text-control text-foreground-muted'
        >
          {`Exporting ${video.progress.done} / ${video.progress.total}`}
        </div>
      )}
      <button
        type='button'
        disabled={!video.running && !video.canStart}
        onClick={video.running ? video.cancel : () => void video.start()}
        className={`${BUTTON_CLASS} ${FIELD_SURFACE_CLASS}`}
      >
        {!video.running && <Download size={14} className='shrink-0' />}
        <span className='truncate'>
          {video.running ? 'Cancel' : 'Export video'}
        </span>
      </button>
    </Properties.Stack>
  );
}

/**
 * Hosts one node's video export, offered only while the node moves
 * (`exportHasMotion`). The export state ends with the panel, the node (keyed
 * by node id) or its motion, so a static node never keeps a video setting.
 */
export function VideoExportForNode({
  targets,
}: {
  targets: readonly ResolvedSceneTarget[];
}) {
  const moves = useExportMotion(targets.map(({ target }) => target));
  return moves ? <VideoExportHost targets={targets} /> : null;
}

function VideoExportHost({
  targets,
}: {
  targets: readonly ResolvedSceneTarget[];
}) {
  const video = useVideoExport(targets);
  return <VideoExportControl video={video} />;
}

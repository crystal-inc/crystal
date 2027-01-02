import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { Download } from '@repo/ui-kit/icons';
import { Properties } from '../index';
import {
  makeDefaultExportSetting,
  useExportSettings,
} from '../hooks/useExportSettings';
import { ExportRow } from './ExportRow';
import { VideoExportForNode } from './VideoExportControl';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

/**
 * Export: a scale and a format on one line, and the button that exports. With
 * nothing stored the section shows a useful default (PNG @1×); editing that
 * virtual row materializes it in `exportSettings`. A layer can hold several
 * settings (an imported or an older file): each has its line, which can be
 * removed down to the last, and the button exports them all, for every selected
 * layer.
 */
export function ExportSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { settings, updateExport, removeExport, exportSelection } =
    useExportSettings(selection.targets);
  const visibleSettings =
    settings.length > 0 ? settings : [makeDefaultExportSetting()];
  // Video exports one node: with several selected there is no video control.
  const only = selection.targets.length === 1 ? selection.targets[0] : null;
  const videoNodeId = only?.target.kind === 'node' ? only.target.nodeId : null;
  const name = selection.nodes.length === 1 ? selection.nodes[0]!.name : null;

  return (
    <Properties.Section label='Export' defaultOpen={false}>
      <Properties.Stack>
        {visibleSettings.map((setting, i) => (
          <ExportRow
            key={i}
            setting={setting}
            onUpdate={(patch) => updateExport(i, patch)}
            onRemove={
              visibleSettings.length > 1 ? () => removeExport(i) : undefined
            }
          />
        ))}
        <button
          type='button'
          onClick={exportSelection}
          className={`flex h-control w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-control text-foreground transition-colors hover:bg-surface-hover ${FIELD_SURFACE_CLASS}`}
        >
          <Download size={14} className='shrink-0' />
          <OverflowFadeText>
            {name ? `Export ${name}` : 'Export selection'}
          </OverflowFadeText>
        </button>
        {videoNodeId && (
          <VideoExportForNode key={videoNodeId} targets={selection.targets} />
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}

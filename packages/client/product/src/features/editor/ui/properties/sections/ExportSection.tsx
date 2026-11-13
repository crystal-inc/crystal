import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { Download } from '@repo/ui-kit/icons';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { Properties } from '../index';
import {
  makeDefaultExportSetting,
  useExportSettings,
} from '../hooks/useExportSettings';
import { ExportRow } from './ExportRow';
import { VideoExportForNode } from './VideoExportControl';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

/**
 * Export: one line per setting (scale and format),
 * a `+` in the header for another, and one button underneath that exports them
 * all. With nothing stored the section shows a useful default (PNG @1×);
 * editing that virtual row materializes it in `exportSettings`.
 */
export function ExportSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { settings, addExport, updateExport, removeExport, runExport } =
    useExportSettings(selection.targets);
  const visibleSettings =
    settings.length > 0 ? settings : [makeDefaultExportSetting()];
  // Video exports one node: with several selected there is no video control.
  const only = selection.targets.length === 1 ? selection.targets[0] : null;
  const videoNodeId = only?.target.kind === 'node' ? only.target.nodeId : null;
  const name = selection.nodes.length === 1 ? selection.nodes[0]!.name : null;

  return (
    <Properties.Section
      label='Export'
      defaultOpen={false}
      action={<SectionAddButton label='Add export' onClick={addExport} />}
    >
      <Properties.Stack gap='1.5'>
        {visibleSettings.map((setting, i) => (
          <ExportRow
            key={i}
            setting={setting}
            onUpdate={(patch) => updateExport(i, patch)}
            onRemove={() => removeExport(i)}
          />
        ))}
        <button
          type='button'
          onClick={() => visibleSettings.forEach(runExport)}
          className='flex h-control w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-control text-foreground transition-colors hover:bg-surface-hover'
          style={{ background: 'var(--panel-input-bg)' }}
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

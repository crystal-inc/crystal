import type { ReactNode } from 'react';
import {
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
} from 'lucide-react';
import { alignNodes, distributeNodes } from '@repo/engine/operations';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';

/**
 * Toolbar-style strip of alignment + distribution actions shown above the
 * property panel for any multi-selection (`ids.length >= 2`).
 *
 * Each button issues a `doc.atomic` so the multi-node write becomes a single
 * undo step. Pure deltas come from `@repo/engine/operations` (`alignNodes`,
 * `distributeNodes`) — no math here.
 */
export function AlignDistributeSection({ ids }: { ids: readonly string[] }) {
  const graph = useSceneStore((s) => s.graph);
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const edit = useEditSelection();

  if (!graph) return null;

  const applyDeltas = (
    label: string,
    deltas: Map<string, { x?: number; y?: number }>,
  ) => {
    if (deltas.size === 0) return;
    edit(label, () => {
      for (const [id, partial] of deltas) updateComponent(id, 'transform', partial);
    });
  };

  const align = (
    axis: 'horizontal' | 'vertical',
    anchor: 'start' | 'center' | 'end',
    label: string,
  ) => applyDeltas(label, alignNodes(graph, ids, axis, anchor));

  const distribute = (axis: 'horizontal' | 'vertical', label: string) =>
    applyDeltas(label, distributeNodes(graph, ids, axis));

  const canDistribute = ids.length >= 3;

  return (
    <div
      className='flex items-center gap-0.5 px-3 py-2'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <AlignButton label='Align left'                onClick={() => align('horizontal', 'start',  'Align left')}            icon={<AlignStartVertical size={14} />} />
      <AlignButton label='Align center horizontally' onClick={() => align('horizontal', 'center', 'Align center H')}        icon={<AlignCenterVertical size={14} />} />
      <AlignButton label='Align right'               onClick={() => align('horizontal', 'end',    'Align right')}           icon={<AlignEndVertical size={14} />} />
      <AlignButton label='Align top'                 onClick={() => align('vertical',   'start',  'Align top')}             icon={<AlignStartHorizontal size={14} />} />
      <AlignButton label='Align center vertically'   onClick={() => align('vertical',   'center', 'Align center V')}        icon={<AlignCenterHorizontal size={14} />} />
      <AlignButton label='Align bottom'              onClick={() => align('vertical',   'end',    'Align bottom')}          icon={<AlignEndHorizontal size={14} />} />
      <AlignButton label='Distribute horizontal' disabled={!canDistribute} onClick={() => distribute('horizontal', 'Distribute horizontal')} icon={<AlignHorizontalDistributeCenter size={14} />} />
      <AlignButton label='Distribute vertical'   disabled={!canDistribute} onClick={() => distribute('vertical',   'Distribute vertical')}   icon={<AlignVerticalDistributeCenter size={14} />} />
    </div>
  );
}

function AlignButton({
  label,
  icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type='button'
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className='inline-flex h-6 w-6 items-center justify-center rounded text-foreground-secondary hover:bg-[var(--color-surface-tertiary)] disabled:opacity-30 disabled:hover:bg-transparent'
    >
      {icon}
    </button>
  );
}

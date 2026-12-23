import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { useState } from 'react';
import {
  useEditingPathId,
  useResolvedSceneTargets,
  useSelectionActions,
} from '@/features/editor/core/hooks';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { PropertySelect } from '../components/PropertySelect';
import type { VertexType } from '@repo/engine/nodes';
import { planContourEdit } from '@repo/engine/operations';
import type { PathEdit } from '@repo/engine/paths';
import { useEditSelection } from '../hooks/useEditSelection';
import { nodeSceneTarget } from '@repo/engine/scene';

const VERTEX_TYPES: { value: VertexType; label: string }[] = [
  { value: 'straight', label: 'Straight' },
  { value: 'mirrored', label: 'Mirrored' },
  { value: 'asymmetric', label: 'Asymmetric' },
  { value: 'disconnected', label: 'Disconnected' },
];

/**
 * Path vertex editing panel: shown when in path edit mode. Mount the
 * inner body with `key={editingPathId}` so per-path local state (like
 * the selected vertex) resets cleanly when the user enters a different
 * path: no useEffect reset needed.
 */
export default function PathEditSection() {
  const editingPathId = useEditingPathId();
  if (!editingPathId) return null;
  return <PathEditBody key={editingPathId} editingPathId={editingPathId} />;
}

function PathEditBody({ editingPathId }: { editingPathId: string }) {
  const { setEditingPathId } = useSelectionActions();
  const { targets } = useResolvedSceneTargets([nodeSceneTarget(editingPathId)]);
  const edit = useEditSelection(targets);
  const node = targets[0]?.node;

  const [selectedVertex, setSelectedVertex] = useState<{
    si: number;
    vi: number;
  } | null>(null);

  if (!node || !node.components.path) return null;

  const pathComp = node.components.path;
  const subPaths = pathComp.subPaths;

  const writeContourEdit = (change: PathEdit): boolean => {
    const planned = planContourEdit(node, change);
    if (planned.kind === 'empty') {
      setEditingPathId(null);
      return false;
    }
    if (planned.kind !== 'edit') return false;
    edit('Edit path', () => planned.intent);
    return true;
  };

  const sel =
    selectedVertex ??
    (subPaths[0] && subPaths[0].vertices.length > 0 ? { si: 0, vi: 0 } : null);
  const currentSubPath = sel ? subPaths[sel.si] : undefined;
  const currentVertex = currentSubPath
    ? currentSubPath.vertices[sel!.vi]
    : undefined;

  const updateVertex = (
    si: number,
    vi: number,
    changes: Partial<{ x: number; y: number; vertexType: VertexType }>,
  ) => {
    writeContourEdit({
      kind: 'set-vertex',
      at: { subPathIndex: si, vertexIndex: vi },
      changes,
    });
  };

  const toggleClosed = (si: number) => {
    writeContourEdit({ kind: 'toggle-closed', subPathIndex: si });
  };

  const deleteVertex = (si: number, vi: number) => {
    const wrote = writeContourEdit({
      kind: 'remove-vertices',
      vertices: [{ subPathIndex: si, vertexIndex: vi }],
    });
    if (wrote) setSelectedVertex(null);
  };

  const vertexOptions: { si: number; vi: number; label: string }[] = [];
  subPaths.forEach((sp, si) => {
    sp.vertices.forEach((_, vi) => {
      vertexOptions.push({ si, vi, label: `${si + 1}-${vi + 1}` });
    });
  });

  return (
    <Properties.Section label='Path Edit'>
      <div className='flex flex-col gap-2'>
        <Properties.Field>
          <div className='flex items-center gap-2'>
            <span className='w-12 text-control text-foreground-muted'>
              Vertex
            </span>
            <PropertySelect
              aria-label='Vertex'
              value={sel ? `${sel.si}-${sel.vi}` : ''}
              options={vertexOptions.map((option) => ({
                value: `${option.si}-${option.vi}`,
                label: `Vertex ${option.label}`,
              }))}
              onChange={(next) => {
                const [si, vi] = next.split('-').map(Number);
                setSelectedVertex({ si: si!, vi: vi! });
              }}
              className='min-w-0 flex-1'
            />
          </div>
        </Properties.Field>

        {sel && currentVertex && (
          <>
            <Properties.Field>
              <Properties.Grid>
                <PropertyInput
                  label='X'
                  labelTooltip='Vertex X position'
                  value={currentVertex.x}
                  onChange={(v) => updateVertex(sel.si, sel.vi, { x: v })}
                />
                <PropertyInput
                  label='Y'
                  labelTooltip='Vertex Y position'
                  value={currentVertex.y}
                  onChange={(v) => updateVertex(sel.si, sel.vi, { y: v })}
                />
              </Properties.Grid>
            </Properties.Field>

            <Properties.Field>
              <div className='flex items-center gap-2'>
                <span className='w-12 text-control text-foreground-muted'>
                  Type
                </span>
                <PropertySelect
                  aria-label='Vertex type'
                  value={currentVertex.vertexType}
                  options={VERTEX_TYPES}
                  onChange={(next) =>
                    updateVertex(sel.si, sel.vi, {
                      vertexType: next as VertexType,
                    })
                  }
                  className='min-w-0 flex-1'
                />
              </div>
            </Properties.Field>

            {currentSubPath && (
              <button
                type='button'
                onClick={() => toggleClosed(sel.si)}
                className={`h-control text-control rounded-md px-3 transition-colors cursor-pointer hover:bg-surface-hover text-foreground-secondary ${FIELD_SURFACE_CLASS}`}
              >
                {currentSubPath.closed ? 'Open path' : 'Close path'}
              </button>
            )}

            <button
              type='button'
              onClick={() => deleteVertex(sel.si, sel.vi)}
              className={`h-control text-control rounded-md px-3 transition-colors cursor-pointer hover:bg-surface-hover text-danger ${FIELD_SURFACE_CLASS}`}
            >
              Delete vertex
            </button>
          </>
        )}
      </div>
    </Properties.Section>
  );
}

import { useState } from 'react';
import {
  useEditingPathId,
  useResolvedSceneTargets,
  useSelectionActions,
  useSceneActions,
} from '@/features/editor/core/hooks';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import type { VertexType } from '@repo/engine/nodes';
import { createSetStructureIntent } from '@repo/engine/operations';
import { useEditSelection } from '../hooks/useEditSelection';
import { nodeSceneTarget } from '@repo/engine/scene';
import { PROPERTY_TARGET } from '../propertyTargets';

const VERTEX_TYPES: { value: VertexType; label: string }[] = [
  { value: 'straight', label: 'Straight' },
  { value: 'mirrored', label: 'Mirrored' },
  { value: 'asymmetric', label: 'Asymmetric' },
  { value: 'disconnected', label: 'Disconnected' },
];

/**
 * Path vertex editing panel — shown when in path edit mode. Mount the
 * inner body with `key={editingPathId}` so per-path local state (like
 * the selected vertex) resets cleanly when the user enters a different
 * path — no useEffect reset needed.
 */
export default function PathEditSection() {
  const editingPathId = useEditingPathId();
  if (!editingPathId) return null;
  return <PathEditBody key={editingPathId} editingPathId={editingPathId} />;
}

function PathEditBody({ editingPathId }: { editingPathId: string }) {
  const { setEditingPathId } = useSelectionActions();
  const { getNode } = useSceneActions();
  const { targets } = useResolvedSceneTargets([nodeSceneTarget(editingPathId)]);
  const edit = useEditSelection(targets);
  const node = getNode(editingPathId);

  const [selectedVertex, setSelectedVertex] = useState<{
    si: number;
    vi: number;
  } | null>(null);

  if (!node || !node.components.path) return null;

  const pathComp = node.components.path;
  const subPaths = pathComp.subPaths;

  const writeSubPaths = (next: typeof subPaths) =>
    edit('Edit path', () =>
      createSetStructureIntent(
        { kind: 'node', nodeId: editingPathId },
        PROPERTY_TARGET.path.subPaths,
        next,
      ),
    );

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
    const newSubPaths = subPaths.map((sp, spIdx) => ({
      ...sp,
      vertices: sp.vertices.map((v, vIdx) => {
        if (spIdx === si && vIdx === vi) {
          const updated = { ...v, ...changes };
          if (changes.vertexType === 'straight') {
            updated.handleIn = null;
            updated.handleOut = null;
          }
          if (
            changes.vertexType &&
            changes.vertexType !== 'straight' &&
            !v.handleIn &&
            !v.handleOut
          ) {
            updated.handleIn = { x: -30, y: 0 };
            updated.handleOut = { x: 30, y: 0 };
          }
          return updated;
        }
        return v;
      }),
    }));
    writeSubPaths(newSubPaths);
  };

  const toggleClosed = (si: number) => {
    const newSubPaths = subPaths.map((sp, idx) => {
      if (idx === si) return { ...sp, closed: !sp.closed };
      return sp;
    });
    writeSubPaths(newSubPaths);
  };

  const deleteVertex = (si: number, vi: number) => {
    const newSubPaths = subPaths
      .map((sp, spIdx) => {
        if (spIdx !== si) return sp;
        return {
          ...sp,
          vertices: sp.vertices.filter((_, vIdx) => vIdx !== vi),
        };
      })
      .filter((sp) => sp.vertices.length > 0);

    if (newSubPaths.length === 0) {
      setEditingPathId(null);
      return;
    }

    writeSubPaths(newSubPaths);
    setSelectedVertex(null);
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
            <span className='text-caption text-foreground-muted w-12'>
              Vertex
            </span>
            <select
              value={sel ? `${sel.si}-${sel.vi}` : ''}
              onChange={(e) => {
                const [si, vi] = e.target.value.split('-').map(Number);
                setSelectedVertex({ si: si!, vi: vi! });
              }}
              className='flex-1 h-7 text-label rounded-md px-2 border-none focus:outline-none focus:ring-1 focus:ring-primary text-foreground'
              style={{ background: 'var(--panel-input-bg)' }}
            >
              {vertexOptions.map((opt) => (
                <option
                  key={`${opt.si}-${opt.vi}`}
                  value={`${opt.si}-${opt.vi}`}
                >
                  Vertex {opt.label}
                </option>
              ))}
            </select>
          </div>
        </Properties.Field>

        {sel && currentVertex && (
          <>
            <Properties.Field>
              <Properties.Grid>
                <PropertyInput
                  label='X'
                  value={currentVertex.x}
                  onChange={(v) => updateVertex(sel.si, sel.vi, { x: v })}
                />
                <PropertyInput
                  label='Y'
                  value={currentVertex.y}
                  onChange={(v) => updateVertex(sel.si, sel.vi, { y: v })}
                />
              </Properties.Grid>
            </Properties.Field>

            <Properties.Field>
              <div className='flex items-center gap-2'>
                <span className='text-caption text-foreground-muted w-12'>
                  Type
                </span>
                <select
                  value={currentVertex.vertexType}
                  onChange={(e) =>
                    updateVertex(sel.si, sel.vi, {
                      vertexType: e.target.value as VertexType,
                    })
                  }
                  className='flex-1 h-7 text-label rounded-md px-2 border-none focus:outline-none focus:ring-1 focus:ring-primary text-foreground'
                  style={{ background: 'var(--panel-input-bg)' }}
                >
                  {VERTEX_TYPES.map((vt) => (
                    <option key={vt.value} value={vt.value}>
                      {vt.label}
                    </option>
                  ))}
                </select>
              </div>
            </Properties.Field>

            {currentSubPath && (
              <button
                type='button'
                onClick={() => toggleClosed(sel.si)}
                className='h-7 text-label rounded-md px-3 transition-colors cursor-pointer hover:bg-surface-hover text-foreground-secondary'
                style={{ background: 'var(--panel-input-bg)' }}
              >
                {currentSubPath.closed ? 'Open path' : 'Close path'}
              </button>
            )}

            <button
              type='button'
              onClick={() => deleteVertex(sel.si, sel.vi)}
              className='h-7 text-label rounded-md px-3 transition-colors cursor-pointer hover:bg-red-500/20 text-red-400'
              style={{ background: 'var(--panel-input-bg)' }}
            >
              Delete vertex
            </button>
          </>
        )}
      </div>
    </Properties.Section>
  );
}

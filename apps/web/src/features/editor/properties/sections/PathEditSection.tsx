import { useState, useEffect } from 'react';
import { useSelectionStore } from '@/features/editor/scene/stores/selection';
import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import type { VertexType } from '@repo/engine/nodes';

const VERTEX_TYPES: { value: VertexType; label: string }[] = [
  { value: 'straight', label: 'Straight' },
  { value: 'mirrored', label: 'Mirrored' },
  { value: 'asymmetric', label: 'Asymmetric' },
  { value: 'disconnected', label: 'Disconnected' },
];

export default function PathEditSection() {
  const editingPathId = useSelectionStore((s) => s.editingPathId);
  const node = useSceneStore((s) => editingPathId ? s.getNode(editingPathId) : undefined);
  const updateComponent = useSceneStore((s) => s.updateComponent);

  const [selectedVertex, setSelectedVertex] = useState<{ si: number; vi: number } | null>(null);

  // Reset selection when editing path changes
  useEffect(() => {
    setSelectedVertex(null);
  }, [editingPathId]);

  if (!editingPathId || !node || !node.components.path) return null;

  const pathComp = node.components.path;
  const subPaths = pathComp.subPaths;

  // Select first vertex by default if none selected
  const sel = selectedVertex ?? (subPaths[0] && subPaths[0].vertices.length > 0 ? { si: 0, vi: 0 } : null);

  const currentSubPath = sel ? subPaths[sel.si] : undefined;
  const currentVertex = currentSubPath ? currentSubPath.vertices[sel!.vi] : undefined;

  const updateVertex = (si: number, vi: number, changes: Partial<{ x: number; y: number; vertexType: VertexType }>) => {
    const newSubPaths = subPaths.map((sp, spIdx) => ({
      ...sp,
      vertices: sp.vertices.map((v, vIdx) => {
        if (spIdx === si && vIdx === vi) {
          const updated = { ...v, ...changes };
          // If changing to straight, remove handles
          if (changes.vertexType === 'straight') {
            updated.handleIn = null;
            updated.handleOut = null;
          }
          // If changing from straight to mirrored, add default handles
          if (changes.vertexType && changes.vertexType !== 'straight' && !v.handleIn && !v.handleOut) {
            updated.handleIn = { x: -30, y: 0 };
            updated.handleOut = { x: 30, y: 0 };
          }
          return updated;
        }
        return v;
      }),
    }));
    updateComponent(editingPathId, 'path', { subPaths: newSubPaths });
  };

  const toggleClosed = (si: number) => {
    const newSubPaths = subPaths.map((sp, idx) => {
      if (idx === si) return { ...sp, closed: !sp.closed };
      return sp;
    });
    updateComponent(editingPathId, 'path', { subPaths: newSubPaths });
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
      // No vertices left, exit edit mode
      useSelectionStore.getState().setEditingPathId(null);
      return;
    }

    updateComponent(editingPathId, 'path', { subPaths: newSubPaths });
    setSelectedVertex(null);
  };

  // Build vertex list for selection
  const vertexOptions: { si: number; vi: number; label: string }[] = [];
  subPaths.forEach((sp, si) => {
    sp.vertices.forEach((_, vi) => {
      vertexOptions.push({ si, vi, label: `${si + 1}-${vi + 1}` });
    });
  });

  return (
    <Section label="Path Edit">
      <div className="flex flex-col gap-2">
        {/* Vertex selector */}
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-foreground-muted w-12">Vertex</span>
          <select
            value={sel ? `${sel.si}-${sel.vi}` : ''}
            onChange={(e) => {
              const [si, vi] = e.target.value.split('-').map(Number);
              setSelectedVertex({ si: si!, vi: vi! });
            }}
            className="flex-1 h-7 text-[11px] rounded px-2 border-none focus:outline-none focus:ring-1 focus:ring-primary text-foreground"
            style={{ background: 'var(--panel-input-bg)' }}
          >
            {vertexOptions.map((opt) => (
              <option key={`${opt.si}-${opt.vi}`} value={`${opt.si}-${opt.vi}`}>
                Vertex {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Vertex coordinates */}
        {sel && currentVertex && (
          <>
            <PropertyGrid>
              <ScrubInput
                label="X"
                value={currentVertex.x}
                onChange={(v) => updateVertex(sel.si, sel.vi, { x: v })}
              />
              <ScrubInput
                label="Y"
                value={currentVertex.y}
                onChange={(v) => updateVertex(sel.si, sel.vi, { y: v })}
              />
            </PropertyGrid>

            {/* Vertex type */}
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-foreground-muted w-12">Type</span>
              <select
                value={currentVertex.vertexType}
                onChange={(e) =>
                  updateVertex(sel.si, sel.vi, { vertexType: e.target.value as VertexType })
                }
                className="flex-1 h-7 text-[11px] rounded px-2 border-none focus:outline-none focus:ring-1 focus:ring-primary text-foreground"
                style={{ background: 'var(--panel-input-bg)' }}
              >
                {VERTEX_TYPES.map((vt) => (
                  <option key={vt.value} value={vt.value}>
                    {vt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Close/Open path toggle */}
            {currentSubPath && (
              <button
                type="button"
                onClick={() => toggleClosed(sel.si)}
                className="h-7 text-[11px] rounded px-3 transition-colors cursor-pointer hover:bg-surface-hover text-foreground-secondary"
                style={{ background: 'var(--panel-input-bg)' }}
              >
                {currentSubPath.closed ? 'Open path' : 'Close path'}
              </button>
            )}

            {/* Delete vertex */}
            <button
              type="button"
              onClick={() => deleteVertex(sel.si, sel.vi)}
              className="h-7 text-[11px] rounded px-3 transition-colors cursor-pointer hover:bg-red-500/20 text-red-400"
              style={{ background: 'var(--panel-input-bg)' }}
            >
              Delete vertex
            </button>
          </>
        )}
      </div>
    </Section>
  );
}

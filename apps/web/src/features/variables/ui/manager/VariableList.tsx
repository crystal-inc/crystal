import { useState, useMemo } from 'react';
import type { Variable, VariableType } from '@repo/engine/variables';
import { useVariableSet } from '../../hooks';
import { VariableGroupHeader } from './VariableGroupHeader';
import { VariableRow } from './VariableRow';

const TYPE_ORDER: VariableType[] = [
  'color', 'opacity', 'dimension', 'number', 'string', 'boolean',
  'fontFamily', 'fontWeight', 'textCase', 'textDecoration',
  'duration', 'cubicBezier',
  'typography', 'boxShadow', 'border', 'composition', 'gradient',
];

const TYPE_LABELS: Record<VariableType, string> = {
  color: 'Color',
  opacity: 'Opacity',
  dimension: 'Dimension',
  number: 'Number',
  string: 'String',
  boolean: 'Boolean',
  fontFamily: 'Font Family',
  fontWeight: 'Font Weight',
  textCase: 'Text Case',
  textDecoration: 'Text Decoration',
  duration: 'Duration',
  cubicBezier: 'Cubic Bezier',
  typography: 'Typography',
  boxShadow: 'Box Shadow',
  border: 'Border',
  composition: 'Composition',
  gradient: 'Gradient',
};

interface VariableListProps {
  setId: string;
  onEditVariable?: (path: string) => void;
  onCreateVariable?: (type: VariableType) => void;
}

export function VariableList({ setId, onEditVariable, onCreateVariable }: VariableListProps) {
  const set = useVariableSet(setId);
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(() => new Set());

  const groupedVariables = useMemo(() => {
    if (!set) return new Map<VariableType, [string, Variable][]>();

    const groups = new Map<VariableType, [string, Variable][]>();
    for (const [path, variable] of Object.entries(set.variables)) {
      const existing = groups.get(variable.type);
      if (existing) {
        existing.push([path, variable]);
      } else {
        groups.set(variable.type, [[path, variable]]);
      }
    }
    return groups;
  }, [set]);

  if (!set) return null;

  const orderedTypes = TYPE_ORDER.filter((t) => groupedVariables.has(t));

  if (orderedTypes.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-[11px] text-[var(--foreground-muted)]">
        No variables in this set
      </div>
    );
  }

  const toggleType = (type: string) => {
    setCollapsedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) {
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  };

  return (
    <div className="flex flex-col">
      {orderedTypes.map((type) => {
        const entries = groupedVariables.get(type)!;
        const collapsed = collapsedTypes.has(type);

        return (
          <div key={type}>
            <VariableGroupHeader
              label={TYPE_LABELS[type]}
              count={entries.length}
              collapsed={collapsed}
              onToggle={() => toggleType(type)}
              onAdd={() => onCreateVariable?.(type)}
            />
            {!collapsed &&
              entries.map(([path, variable]) => (
                <VariableRow
                  key={path}
                  path={path}
                  variable={variable}
                  onClick={() => onEditVariable?.(path)}
                />
              ))}
          </div>
        );
      })}
    </div>
  );
}

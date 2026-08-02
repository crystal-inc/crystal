import { useMemo } from 'react';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { PanelCard } from './PanelCard';
import {
  useSelectedIds,
  useSceneActions,
  useInspectorContent,
} from '@/features/editor/core/hooks';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import {
  ELEMENT_SECTIONS,
  type SectionType,
} from '@/features/editor/core/constants/elementSections';
import { getMultiSelectionSections } from '@/features/editor/core/utils/getMultiSelectionSections';
import { hasComponent } from '@repo/engine/nodes';
import { resolveStyleTargetIds } from '@repo/engine/scene';
import { Properties } from '@/features/editor/ui/properties';
import {
  NodeNameInput,
  FramePresetsGrid,
  TransformInputs,
  LayoutGridSection,
  FillInputs,
  StrokeInputs,
  CornerRadiusInputs,
  RadialShapeInputs,
  TextInputs,
  EffectsInputs,
  AppearanceInputs,
  ArrowheadInputs,
  ImageInputs,
  PageSection,
  PreferencesSection,
  PathEditSection,
  ComponentSection,
  ModeOverrideSection,
  LayoutChildInputs,
  AlignDistributeSection,
  ExportSection,
} from '@/features/editor/ui/properties/sections';

export function PrimaryPropertiesPanel() {
  // Mirrors `Sidebar`: the panel OWNS its inner card, so the surface around it
  // (the sidebar's docked `Panel.Root`, the inspector's `FloatingContainer`)
  // only has to supply the silhouette. `min-h-0` lets the scroll container
  // shrink in the flex column (scrolls instead of clipping).
  return (
    <PanelCard className='flex flex-col flex-1 min-h-0'>
      <ScrollArea className='flex-1 min-h-0'>
        <PropertiesPanelContent />
      </ScrollArea>
    </PanelCard>
  );
}

/**
 * What the properties panel shows — driven by the single source of truth
 * `useInspectorContent` (from which `useInspectorVisible` also derives, so the
 * collapsed-chrome visibility can't drift). A new branch = one arm here + one
 * union member.
 */
function PropertiesPanelContent() {
  const content = useInspectorContent();

  switch (content) {
    case 'path':
      return (
        <div className='pt-3'>
          <PathEditSection />
        </div>
      );
    case 'selection':
      return <SelectionInspector />;
    case 'frame-presets':
      return (
        <div className='pt-3'>
          <FramePresetsGrid />
        </div>
      );
    case 'default':
      return (
        <Properties.Stack gap='0' className='pt-3'>
          <PageSection />
          <PreferencesSection />
        </Properties.Stack>
      );
  }
}

/**
 * Renders the selected-node inspector for either single- or multi-selection.
 * Single-selection: sections come from the static `ELEMENT_SECTIONS` registry.
 * Multi-selection: `getMultiSelectionSections` intersects them — strict on
 * node-type capability, lenient on per-instance presence for fills/strokes/
 * effects/cornerRadius (with `missingIds` tracked but not used by the panel today).
 */
function SelectionInspector() {
  const selectedIds = useSelectedIds();
  const { getNode } = useSceneActions();
  const graph = useSceneStore((s) => s.graph);

  const ids = useMemo(() => [...selectedIds], [selectedIds]);
  const singleNode = ids.length === 1 ? getNode(ids[0]) : null;

  const sectionTypes = useMemo<readonly SectionType[]>(() => {
    if (ids.length === 0 || !graph) return [];
    if (singleNode) {
      return ELEMENT_SECTIONS[singleNode.type]?.map((s) => s.type) ?? [];
    }
    return getMultiSelectionSections(graph, ids).map((s) => s.type);
  }, [ids, graph, singleNode]);

  const has = (type: SectionType) => sectionTypes.includes(type);

  // A group has no paint box, but it does own subtree-composited properties.
  // Resolve every style property through the engine's explicit policy so reads,
  // mixed-state detection, writes, and future callers cannot drift apart.
  const styleTargetIds = useMemo(() => {
    if (!graph) {
      return { fill: [], stroke: [], cornerRadius: [], effect: [] };
    }
    return {
      fill: resolveStyleTargetIds(graph, ids, 'fill'),
      stroke: resolveStyleTargetIds(graph, ids, 'stroke'),
      cornerRadius: resolveStyleTargetIds(graph, ids, 'cornerRadius'),
      effect: resolveStyleTargetIds(graph, ids, 'effect'),
    };
  }, [graph, ids]);

  // Empty multi-selection (every node missing from the graph) — render nothing.
  if (ids.length >= 2 && sectionTypes.length === 0) return null;

  return (
    <Properties.Stack gap='0'>
      {ids.length >= 2 && <AlignDistributeSection ids={ids} />}
      {singleNode && <NodeNameInput nodeId={singleNode.id} />}
      {singleNode && <ComponentSection nodeId={singleNode.id} />}
      {has('transform') && <TransformInputs ids={ids} />}
      {has('layoutGrid') && <LayoutGridSection ids={ids} />}
      {has('radialShape') && <RadialShapeInputs ids={ids} />}
      {singleNode && <LayoutChildInputs ids={ids} />}
      {has('fill') && <FillInputs ids={styleTargetIds.fill} />}
      {has('stroke') && <StrokeInputs ids={styleTargetIds.stroke} />}
      {has('cornerRadius') && (
        <CornerRadiusInputs ids={styleTargetIds.cornerRadius} />
      )}
      {has('text') && <TextInputs ids={ids} />}
      {has('effects') && <EffectsInputs ids={styleTargetIds.effect} />}
      {singleNode && hasComponent(singleNode, 'children') && (
        <ModeOverrideSection nodeId={singleNode.id} />
      )}
      {has('appearance') && <AppearanceInputs ids={ids} />}
      {has('arrowheads') && <ArrowheadInputs ids={ids} />}
      {has('image') && <ImageInputs ids={ids} />}
      {has('export') && <ExportSection ids={ids} />}
    </Properties.Stack>
  );
}

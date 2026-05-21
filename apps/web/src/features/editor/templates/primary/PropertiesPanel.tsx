import { useMemo } from 'react';
import {
  useSelectedIds,
  useEditingPathId,
  useActiveTool,
  useSceneActions,
} from '@/features/editor/core/hooks';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { ELEMENT_SECTIONS, type SectionType } from '@/features/editor/core/constants/elementSections';
import { getMultiSelectionSections } from '@/features/editor/core/utils/getMultiSelectionSections';
import { hasComponent } from '@repo/engine/nodes';
import { Properties } from '@/features/editor/ui/properties';
import {
  NodeNameInput,
  FramePresetsGrid,
  TransformInputs,
  FillInputs,
  StrokeInputs,
  CornerRadiusInputs,
  TextInputs,
  EffectsInputs,
  AppearanceInputs,
  ArrowheadInputs,
  ImageInputs,
  PageSection,
  VariablesSection,
  PreferencesSection,
  PathEditSection,
  ComponentSection,
  ModeOverrideSection,
  LayoutChildInputs,
  AlignDistributeSection,
} from '@/features/editor/ui/properties/sections'

export function PrimaryPropertiesPanel() {
  const selectedIds = useSelectedIds();
  const editingPathId = useEditingPathId();
  const { activeTool } = useActiveTool();

  // Path edit mode — show path vertex editor
  if (editingPathId)
    return (
      <div className='pt-3'>
        <PathEditSection />
      </div>
    );

  if (selectedIds.size === 0) {
    if (activeTool === 'frame')
      return (
        <div className='pt-3'>
          <FramePresetsGrid />
        </div>
      );
    // Document-level inspector. Sections mirror the selected-node panel
    // grammar (Section + chevron + optional action), so empty state and
    // selected state feel like one coherent system.
    return (
      <Properties.Stack>
        <PageSection />
        <VariablesSection />
        <PreferencesSection />
      </Properties.Stack>
    );
  }

  return <SelectionInspector />;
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

  // Empty multi-selection (every node missing from the graph) — render nothing.
  if (ids.length >= 2 && sectionTypes.length === 0) return null;

  return (
    <Properties.Stack>
      {ids.length >= 2 && <AlignDistributeSection ids={ids} />}
      {singleNode && <NodeNameInput nodeId={singleNode.id} />}
      {singleNode && <ComponentSection nodeId={singleNode.id} />}
      {has('transform') && <TransformInputs ids={ids} />}
      {singleNode && <LayoutChildInputs ids={ids} />}
      {has('fill') && <FillInputs ids={ids} />}
      {has('stroke') && <StrokeInputs ids={ids} />}
      {has('cornerRadius') && <CornerRadiusInputs ids={ids} />}
      {has('text') && singleNode && <TextInputs nodeId={singleNode.id} />}
      {has('effects') && <EffectsInputs ids={ids} />}
      {singleNode && hasComponent(singleNode, 'children') && <ModeOverrideSection nodeId={singleNode.id} />}
      {has('appearance') && <AppearanceInputs ids={ids} />}
      {has('arrowheads') && <ArrowheadInputs ids={ids} />}
      {has('image') && <ImageInputs ids={ids} />}
    </Properties.Stack>
  );
}

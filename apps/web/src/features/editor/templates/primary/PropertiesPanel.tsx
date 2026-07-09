import { useMemo, useState } from 'react';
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
  ConstraintsSection,
  LayoutGridSection,
  FillInputs,
  StrokeInputs,
  CornerRadiusInputs,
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
  // Mirrors `PrimaryLayersPanel`: the panel OWNS its white card (view-in-view)
  // inside the `Panel.Root` glass, so `Layout` composes both side panels the
  // same way — `Panel.Root > <PrimaryXPanel /> > ResizeHandle`. `min-h-0` lets
  // the scroll container shrink in the flex column (scrolls instead of clipping).
  return (
    <PanelCard className="flex flex-col flex-1 min-h-0">
      <ScrollArea className="flex-1 min-h-0">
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
        <Properties.Stack className='pt-3'>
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

  // Constraints are rarely changed, so the section is hidden behind a toggle in
  // the Position header (mature-tool affordance). The open state is remembered
  // across selections while the inspector stays mounted.
  const [constraintsOpen, setConstraintsOpen] = useState(false);

  // A box-less container (group) is transparent for visual STYLE: a Fill /
  // Stroke / Effects edit against a selected group targets its paintable
  // children, not the group itself (a group has no body to paint or cast a
  // shadow from — the edit must land where it renders). The remaining sections
  // (transform, appearance, cornerRadius, …) stay on the raw selection — those
  // ARE real group properties.
  const styleIds = useMemo(
    () => (graph ? resolveStyleTargetIds(graph, ids) : ids),
    [graph, ids],
  );

  // Empty multi-selection (every node missing from the graph) — render nothing.
  if (ids.length >= 2 && sectionTypes.length === 0) return null;

  return (
    <Properties.Stack>
      {ids.length >= 2 && <AlignDistributeSection ids={ids} />}
      {singleNode && <NodeNameInput nodeId={singleNode.id} />}
      {singleNode && <ComponentSection nodeId={singleNode.id} />}
      {has('transform') && (
        <TransformInputs
          ids={ids}
          constraintsToggle={
            has('constraints')
              ? { open: constraintsOpen, onToggle: () => setConstraintsOpen((o) => !o) }
              : undefined
          }
        />
      )}
      {has('constraints') && constraintsOpen && <ConstraintsSection ids={ids} />}
      {has('layoutGrid') && <LayoutGridSection ids={ids} />}
      {singleNode && <LayoutChildInputs ids={ids} />}
      {has('fill') && <FillInputs ids={styleIds} />}
      {has('stroke') && <StrokeInputs ids={styleIds} />}
      {has('cornerRadius') && <CornerRadiusInputs ids={ids} />}
      {has('text') && <TextInputs ids={ids} />}
      {has('effects') && <EffectsInputs ids={styleIds} />}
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

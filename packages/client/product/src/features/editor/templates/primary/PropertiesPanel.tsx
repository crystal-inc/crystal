import { CanvasPropertyEditScope } from '../../core/workspace/CanvasPropertyEditScope';
import { ReactProfilerBoundary } from '../../devtools/ReactProfilerBoundary';
import { useMemo } from 'react';
import { Panel } from '@/shared/panel';
import {
  useInspectorContent,
  useResolvedSceneTargets,
  useSelectedScene,
} from '@/features/editor/core/hooks';
import { hasComponent } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  resolveStyleTargetIds,
  type SceneTarget,
} from '@repo/engine/scene';
import { Properties } from '@/features/editor/ui/properties';
import { InstanceOptionsMenu } from '@/features/editor/ui/properties/instance-menu';
import {
  NodeNameInput,
  FramePresetsPanel,
  TransformInputs,
  FillInputs,
  StrokeInputs,
  RadialShapeInputs,
  TextInputs,
  EffectsInputs,
  AppearanceInputs,
  CornerRadiusInputs,
  ArrowheadInputs,
  ImageInputs,
  PageSection,
  PreferencesSection,
  PathEditSection,
  ComponentSection,
  LayoutChildInputs,
  AlignDistributeSection,
  ExportSection,
} from '@/features/editor/ui/properties/sections';
import {
  createPropertyPanelSelection,
  type PropertyPanelSectionId,
} from '@/features/editor/ui/properties/propertyPanelRegistry';
import { PropertyDecisionBoundary } from '@/features/editor/ui/properties/PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';

export function PrimaryPropertiesPanel() {
  return (
    <CanvasPropertyEditScope>
      <Panel.Content className='pb-12'>
        <Panel.Body>
          <PropertiesPanelContent />
        </Panel.Body>
      </Panel.Content>
    </CanvasPropertyEditScope>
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
      return <SelectionInspector showPathEdit />;
    case 'selection':
      return <SelectionInspector />;
    case 'frame-presets':
      return (
        <div className='pt-3'>
          <FramePresetsPanel />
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
 * Renders the exact selected scene targets. Product owns presentation order;
 * Engine decides support and editability for ordinary nodes and virtual
 * instance layers through the same property schema.
 */
function SelectionInspector({
  showPathEdit = false,
}: {
  showPathEdit?: boolean;
}) {
  const { targets, graph } = useSelectedScene();
  const selection = useMemo(
    () => createPropertyPanelSelection(targets),
    [targets],
  );
  const singleTarget = targets.length === 1 ? targets[0] : undefined;
  const isMultiInstanceSelection =
    selection.nodeIds.length >= 2 &&
    selection.nodeIds.length === targets.length &&
    selection.nodes.every((node) => hasComponent(node, 'instance'));

  const sectionTypes = useMemo(
    () => new Set(selection.sections.map(({ id }) => id)),
    [selection],
  );
  const has = (type: PropertyPanelSectionId) => sectionTypes.has(type);

  // A group has no paint box, but it does own subtree-composited properties.
  // Resolve every style property through the engine's explicit policy so reads,
  // mixed-state detection, writes, and future callers cannot drift apart.
  const styleSceneTargets = useMemo(() => {
    const selectedSceneTargets = targets.map(({ target }) => target);
    if (!graph || selection.nodeIds.length !== targets.length) {
      return {
        fill: selectedSceneTargets,
        stroke: selectedSceneTargets,
        cornerRadius: selectedSceneTargets,
        effect: selectedSceneTargets,
      };
    }
    const resolve = (
      property: Parameters<typeof resolveStyleTargetIds>[2],
    ): SceneTarget[] =>
      resolveStyleTargetIds(graph, selection.nodeIds, property).map(
        nodeSceneTarget,
      );
    return {
      fill: resolve('fill'),
      stroke: resolve('stroke'),
      cornerRadius: resolve('cornerRadius'),
      effect: resolve('effect'),
    };
  }, [graph, selection.nodeIds, targets]);
  const { targets: fillTargets } = useResolvedSceneTargets(
    styleSceneTargets.fill,
  );
  const { targets: strokeTargets } = useResolvedSceneTargets(
    styleSceneTargets.stroke,
  );
  const { targets: cornerRadiusTargets } = useResolvedSceneTargets(
    styleSceneTargets.cornerRadius,
  );
  const { targets: effectTargets } = useResolvedSceneTargets(
    styleSceneTargets.effect,
  );
  const fillSelection = useMemo(
    () => createPropertyPanelSelection(fillTargets),
    [fillTargets],
  );
  const strokeSelection = useMemo(
    () => createPropertyPanelSelection(strokeTargets),
    [strokeTargets],
  );
  const cornerRadiusSelection = useMemo(
    () => createPropertyPanelSelection(cornerRadiusTargets),
    [cornerRadiusTargets],
  );
  const effectSelection = useMemo(
    () => createPropertyPanelSelection(effectTargets),
    [effectTargets],
  );

  if (targets.length === 0) return showPathEdit ? <PathEditSection /> : null;

  return (
    <Properties.Stack gap='0'>
      {selection.nodeIds.length >= 2 &&
        selection.nodeIds.length === targets.length && (
          <AlignDistributeSection
            ids={selection.nodeIds}
            action={
              isMultiInstanceSelection ? (
                <InstanceOptionsMenu
                  targets={targets.map(({ target }) => target)}
                />
              ) : undefined
            }
          />
        )}
      {singleTarget && <NodeNameInput selection={selection} />}
      {showPathEdit && <PathEditSection />}
      {singleTarget && <ComponentSection selection={selection} />}
      {has('transform') && (
        <ReactProfilerBoundary id='inspector-transform'>
          <TransformInputs selection={selection} showPosition={!singleTarget} />
        </ReactProfilerBoundary>
      )}
      {/* Layout-grid authoring is unfinished and not needed right now, so its
          section stays hidden. Keep existing grid data and rendering intact. */}
      {has('radialShape') && (
        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.radialShape.pointCount,
          )}
        >
          <RadialShapeInputs selection={selection} />
        </PropertyDecisionBoundary>
      )}
      {has('layoutChild') && (
        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.layoutChild.participation,
          )}
        >
          <LayoutChildInputs selection={selection} />
        </PropertyDecisionBoundary>
      )}
      {fillSelection.property(PROPERTY_TARGET.fills).supported && (
        <PropertyDecisionBoundary
          availability={fillSelection.property(PROPERTY_TARGET.fills)}
        >
          <ReactProfilerBoundary id='inspector-fill'>
            <FillInputs selection={fillSelection} />
          </ReactProfilerBoundary>
        </PropertyDecisionBoundary>
      )}
      {strokeSelection.property(PROPERTY_TARGET.strokes).supported && (
        <PropertyDecisionBoundary
          availability={strokeSelection.property(PROPERTY_TARGET.strokes)}
        >
          <ReactProfilerBoundary id='inspector-stroke'>
            <StrokeInputs selection={strokeSelection} />
          </ReactProfilerBoundary>
        </PropertyDecisionBoundary>
      )}
      {cornerRadiusSelection.property(PROPERTY_TARGET.cornerRadius)
        .supported && (
        <PropertyDecisionBoundary
          availability={cornerRadiusSelection.property(
            PROPERTY_TARGET.cornerRadius,
          )}
        >
          <ReactProfilerBoundary id='inspector-corners'>
            <CornerRadiusInputs selection={cornerRadiusSelection} />
          </ReactProfilerBoundary>
        </PropertyDecisionBoundary>
      )}
      {has('text') && <TextInputs selection={selection} />}
      {effectSelection.property(PROPERTY_TARGET.effects).supported && (
        <PropertyDecisionBoundary
          availability={effectSelection.property(PROPERTY_TARGET.effects)}
        >
          <ReactProfilerBoundary id='inspector-effects'>
            <EffectsInputs selection={effectSelection} />
          </ReactProfilerBoundary>
        </PropertyDecisionBoundary>
      )}
      {has('appearance') && (
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.appearance.opacity)}
        >
          {/* The Theme override rides INSIDE Appearance rather than in a
           *  category of its own — it is one control, and what it does is
           *  change how the node looks without changing the node. Its gate
           *  stays here, where the panel already decides what a selection is:
           *  a Theme is resolved per container, so the row is offered for a
           *  single node that can hold children and for nothing else. Passing
           *  the id rather than the condition keeps Appearance from having to
           *  re-derive a decision this file has already made. */}
          <ReactProfilerBoundary id='inspector-appearance'>
            <AppearanceInputs
              selection={selection}
              themeOverrideNodeId={
                singleTarget?.target.kind === 'node' &&
                hasComponent(singleTarget.node, 'children')
                  ? singleTarget.target.nodeId
                  : undefined
              }
            />
          </ReactProfilerBoundary>
        </PropertyDecisionBoundary>
      )}
      {has('arrowheads') && (
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.arrowheads.start)}
        >
          <ArrowheadInputs selection={selection} />
        </PropertyDecisionBoundary>
      )}
      {has('image') && (
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.image.src)}
        >
          <ImageInputs selection={selection} />
        </PropertyDecisionBoundary>
      )}
      {has('export') && (
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.exportSettings)}
        >
          <ExportSection selection={selection} />
        </PropertyDecisionBoundary>
      )}
    </Properties.Stack>
  );
}

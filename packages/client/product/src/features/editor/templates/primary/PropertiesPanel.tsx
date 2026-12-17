import { DrawingInspector } from '@/features/editor/ui/properties/sections/DrawingInspector';
import { CanvasPropertyEditScope } from '../../core/workspace/CanvasPropertyEditScope';
import { ReactProfilerBoundary } from '../../devtools/ReactProfilerBoundary';
import { useMemo } from 'react';
import { Panel } from '@/shared/panel';
import {
  useInspectorContent,
  usePropertiesPanelMode,
  useResolvedSceneTargetGroups,
  useSelectedScene,
} from '@/features/editor/core/hooks';
import { hasComponent } from '@repo/engine/nodes';
import { TooltipSizeProvider } from '@repo/ui-kit/overlays';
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
  LayoutSection,
  FillInputs,
  StrokeInputs,
  RadialShapeInputs,
  TextInputs,
  EffectsInputs,
  AppearanceInputs,
  BehaviorSection,
  PropertiesModeSwitch,
  PrototypeSection,
  PrototypePageSection,
  ImageInputs,
  PathEditSection,
  ComponentSection,
  AlignDistributeSection,
  ExportSection,
} from '@/features/editor/ui/properties/sections';
import { type PropertyPanelSectionId } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { usePropertyPanelSelection } from '@/features/editor/ui/properties/hooks/usePropertyPanelSelection';
import { PropertyDecisionBoundary } from '@/features/editor/ui/properties/PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';
import { SelectionColorsSection } from '@/features/editor/ui/properties/sections/SelectionColorsSection';
import { useConnectScreensWithAi } from './useConnectScreensWithAi';

export function PrimaryPropertiesPanel() {
  return (
    <CanvasPropertyEditScope>
      <Panel.Content>
        <Panel.Body data-properties-scroll=''>
          {/* The breathing room below the last section scrolls with the content,
              so the panel itself runs to its bottom edge. */}
          <div data-properties-panel='' className='pb-12'>
            <TooltipSizeProvider size='compact'>
              <PropertiesPanelContent />
            </TooltipSizeProvider>
          </div>
        </Panel.Body>
      </Panel.Content>
    </CanvasPropertyEditScope>
  );
}

/**
 * What the properties panel shows: driven by the single source of truth
 * `useInspectorContent` (from which `useInspectorVisible` also derives, so the
 * collapsed-chrome visibility can't drift). A new branch = one arm here + one
 * union member.
 */
function PropertiesPanelContent() {
  const content = useInspectorContent();

  switch (content) {
    case 'drawing':
      return <DrawingInspector />;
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
    case 'prototype-page':
      return <PrototypePageInspector />;
    case 'default':
      return null;
  }
}

/**
 * Prototype mode with nothing selected: the page's flows, under the same
 * Design | Prototype tabs, so the mode stays on screen after the selection
 * is cleared.
 */
function PrototypePageInspector() {
  const panelMode = usePropertiesPanelMode();
  const connectScreensWithAi = useConnectScreensWithAi();
  return (
    <Properties.Stack gap='0'>
      <PropertiesModeSwitch
        mode={panelMode.mode}
        onChange={panelMode.setMode}
      />
      <PrototypePageSection onConnectWithAi={connectScreensWithAi} />
    </Properties.Stack>
  );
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
  const panelMode = usePropertiesPanelMode();
  const { targets, addresses, ids, graph } =
    useSelectedScene('except-position');
  const selection = usePropertyPanelSelection(targets);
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
    if (!graph || ids.length !== addresses.length) {
      return {
        fill: addresses,
        stroke: addresses,
        cornerRadius: addresses,
        effect: addresses,
      };
    }
    const resolve = (
      property: Parameters<typeof resolveStyleTargetIds>[2],
    ): SceneTarget[] =>
      resolveStyleTargetIds(graph, ids, property).map(nodeSceneTarget);
    return {
      fill: resolve('fill'),
      stroke: resolve('stroke'),
      cornerRadius: resolve('cornerRadius'),
      effect: resolve('effect'),
    };
  }, [graph, ids, addresses]);
  const {
    fill: fillTargets,
    stroke: strokeTargets,
    cornerRadius: cornerRadiusTargets,
    effect: effectTargets,
  } = useResolvedSceneTargetGroups(
    styleSceneTargets,
    targets,
    'except-position',
  );
  const fillSelection = usePropertyPanelSelection(fillTargets, selection);
  const strokeSelection = usePropertyPanelSelection(strokeTargets, selection);
  const cornerRadiusSelection = usePropertyPanelSelection(
    cornerRadiusTargets,
    selection,
  );
  const effectSelection = usePropertyPanelSelection(effectTargets, selection);

  if (targets.length === 0) return showPathEdit ? <PathEditSection /> : null;

  const modeSwitch = (
    <PropertiesModeSwitch mode={panelMode.mode} onChange={panelMode.setMode} />
  );
  if (panelMode.mode === 'prototype') {
    return (
      <Properties.Stack gap='0'>
        {modeSwitch}
        <PrototypeSection selection={selection} />
      </Properties.Stack>
    );
  }

  return (
    <Properties.Stack gap='0'>
      {modeSwitch}
      {selection.nodeIds.length === targets.length && (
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
      {has('transform') && (
        <ReactProfilerBoundary id='inspector-transform'>
          <TransformInputs graph={graph} selection={selection} />
        </ReactProfilerBoundary>
      )}
      {/* Below position, rotation and constraints: what the node IS as a
          component comes after where it sits. */}
      {singleTarget && <ComponentSection selection={selection} />}
      {has('transform') && <LayoutSection selection={selection} />}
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
           *  category of its own. It is one control, and what it does is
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
              cornerRadius={
                cornerRadiusSelection.property(PROPERTY_TARGET.cornerRadius)
                  .supported
                  ? {
                      selection: cornerRadiusSelection,
                      availability: cornerRadiusSelection.property(
                        PROPERTY_TARGET.cornerRadius,
                      ),
                    }
                  : undefined
              }
            />
          </ReactProfilerBoundary>
        </PropertyDecisionBoundary>
      )}
      {has('behavior') && (
        <ReactProfilerBoundary id='inspector-behavior'>
          <BehaviorSection selection={selection} />
        </ReactProfilerBoundary>
      )}
      {has('image') && (
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.image.src)}
        >
          <ImageInputs selection={selection} />
        </PropertyDecisionBoundary>
      )}
      <SelectionColorsSection />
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

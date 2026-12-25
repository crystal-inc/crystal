import { DrawingInspector } from '@/features/editor/ui/properties/sections/DrawingInspector';
import { CanvasPropertyEditScope } from '../../core/workspace/CanvasPropertyEditScope';
import { ReactProfilerBoundary } from '../../devtools/ReactProfilerBoundary';
import { useMemo } from 'react';
import {
  useInspectorContent,
  usePropertiesPanelMode,
  useResolvedSceneTargetGroups,
  useSelectedScene,
} from '@/features/editor/core/hooks';
import { hasComponent } from '@repo/engine/nodes';
import { TooltipSizeProvider } from '@repo/ui-kit/overlays';
import { PANEL_CARD_CLASS } from '@/shared/app-shell';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  nodeSceneTarget,
  resolveStyleTargetIds,
  type SceneTarget,
} from '@repo/engine/scene';
import { InspectorHeader } from '@/features/editor/ui/properties/components/InspectorHeader';
import { InstanceOptionsMenu } from '@/features/editor/ui/properties/instance-menu';
import { Layers } from '@repo/ui-kit/icons';
import {
  NodeNameInput,
  FramePresetsPanel,
  LayoutSection,
  FillInputs,
  StrokeInputs,
  RadialShapeInputs,
  TextInputs,
  EffectsInputs,
  AppearanceInputs,
  PropertiesModeSwitch,
  PrototypeSection,
  PrototypePageSection,
  ImageInputs,
  PathEditSection,
  ComponentSection,
  ExportSection,
} from '@/features/editor/ui/properties/sections';
import { type PropertyPanelSectionId } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { usePropertyPanelSelection } from '@/features/editor/ui/properties/hooks/usePropertyPanelSelection';
import { PropertyDecisionBoundary } from '@/features/editor/ui/properties/PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';
import { SelectionColorsSection } from '@/features/editor/ui/properties/sections/SelectionColorsSection';
import { useConnectScreensWithAi } from './useConnectScreensWithAi';

/**
 * What the inspector's card holds: its sections, 12px apart with no lines between
 * them, each name 4px over what it names.
 */
export function PrimaryPropertiesPanel() {
  return (
    <CanvasPropertyEditScope>
      <div
        data-properties-panel=''
        className={cn(
          PANEL_CARD_CLASS,
          'gap-3 empty:hidden has-[>:nth-child(2)]:pb-3',
        )}
      >
        <TooltipSizeProvider size='compact'>
          <PropertiesPanelContent />
        </TooltipSizeProvider>
      </div>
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
      return <FramePresetsPanel />;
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
    <>
      <PropertiesModeSwitch
        mode={panelMode.mode}
        onChange={panelMode.setMode}
      />
      <PrototypePageSection onConnectWithAi={connectScreensWithAi} />
    </>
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

  // First in both modes, so the tabs stay put when the mode is switched.
  const modeSwitch = (
    <PropertiesModeSwitch mode={panelMode.mode} onChange={panelMode.setMode} />
  );
  if (panelMode.mode === 'prototype') {
    return (
      <>
        {modeSwitch}
        <PrototypeSection selection={selection} />
      </>
    );
  }

  return (
    <>
      {modeSwitch}
      {/* What is selected. */}
      {singleTarget ? (
        <NodeNameInput selection={selection} />
      ) : (
        <InspectorHeader
          icon={<Layers size={14} aria-hidden='true' />}
          actions={
            isMultiInstanceSelection && (
              <InstanceOptionsMenu
                targets={targets.map(({ target }) => target)}
              />
            )
          }
        >
          {`${targets.length} layers`}
        </InspectorHeader>
      )}
      {showPathEdit && <PathEditSection />}
      {has('transform') && (
        <ReactProfilerBoundary id='inspector-transform'>
          <LayoutSection graph={graph} selection={selection} />
        </ReactProfilerBoundary>
      )}
      {/* What the node IS as a component comes after where it sits. */}
      {singleTarget && <ComponentSection selection={selection} />}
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
      {has('text') && <TextInputs selection={selection} />}
      {/* What it is painted with: names that have nothing under them yet stand
          together as one list. */}
      <div className='flex flex-col gap-1 empty:hidden [&>:not(:last-child)_[data-section-body]]:pb-2'>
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
        {effectSelection.property(PROPERTY_TARGET.effects).supported && (
          <PropertyDecisionBoundary
            availability={effectSelection.property(PROPERTY_TARGET.effects)}
          >
            <ReactProfilerBoundary id='inspector-effects'>
              <EffectsInputs selection={effectSelection} />
            </ReactProfilerBoundary>
          </PropertyDecisionBoundary>
        )}
      </div>
      {has('image') && (
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.image.src)}
        >
          <ImageInputs selection={selection} />
        </PropertyDecisionBoundary>
      )}
      <SelectionColorsSection />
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
      {has('export') && (
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.exportSettings)}
        >
          <ExportSection selection={selection} />
        </PropertyDecisionBoundary>
      )}
    </>
  );
}

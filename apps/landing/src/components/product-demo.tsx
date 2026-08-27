import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalLens, type CrystalLensState } from './crystal-lens';
import { CrystalMark } from './crystal-mark';
import styles from './landing-page.module.css';

type ProductDemoProps = {
  compact?: boolean;
  focus?: ProductDemoFocus;
};

export type ProductDemoFocus = 'selection' | 'variants' | 'agent' | 'resolved';

const agentState: CrystalLensState = 'agent-active';
const toolMarks = landingCopy.demoTools;
const layerRows = landingCopy.demoLayers;
const agentActivity = landingCopy.demoAgentActivity;
const variantLabels = landingCopy.demoVariants;
const artboardBlocks = [
  {
    id: 'editorial-grid',
    label: landingCopy.demoArtboards[0],
    layout: 'editorial',
    selected: false,
  },
  {
    id: 'selected-composition',
    label: landingCopy.demoArtboards[1],
    layout: 'selected',
    selected: true,
  },
  {
    id: 'modular-study',
    label: landingCopy.demoArtboards[2],
    layout: 'modular',
    selected: false,
  },
] as const;

export function ProductDemo({
  compact = false,
  focus = 'resolved',
}: ProductDemoProps): JSX.Element {
  const demoClassName = compact
    ? `${styles.productDemo} ${styles.productDemoCompact}`
    : `${styles.productDemo} ${styles.productDemoFull}`;

  return (
    <div
      aria-label={landingCopy.demoLabel}
      className={demoClassName}
      data-agent-state={agentState}
      data-compact={compact ? 'true' : 'false'}
      data-demo-focus={focus}
      data-demo-placement={compact ? 'compact' : 'full'}
    >
      {' '}
      <div className={styles.demoToolbar} data-demo-part="toolbar">
        <div className={styles.demoIdentity}>
          <CrystalMark className={styles.demoMark} />
          <span>{landingCopy.demoDocument} </span>
        </div>
        <div className={styles.demoToolGroup}>
          {toolMarks.map((tool, index) => (
            <span
              aria-disabled="true"
              className={styles.demoTool}
              data-tool-index={index}
              key={tool}
            >
              <span aria-hidden="true" className={styles.demoToolGlyph} />
              <span>{tool} </span>
            </span>
          ))}
        </div>
        <span aria-disabled="true" className={styles.demoToolbarMeta}>
          {landingCopy.action}{' '}
        </span>
      </div>

      <div className={styles.editorShell}>
        <aside className={styles.layerRail} data-demo-part="layers">
          <div className={styles.railHeading}>{landingCopy.demoLabel} </div>
          <div className={styles.layerTree}>
            {layerRows.map((layer, index) => (
              <div
                className={styles.layerRow}
                data-layer-depth={
                  index === 0 ? 'root' : index % 3 === 0 ? 'deep' : 'nested'
                }
                key={layer}
              >
                <span aria-hidden="true" className={styles.layerDisclosure} />
                <span aria-hidden="true" className={styles.layerIcon} />
                <span>{layer} </span>
              </div>
            ))}
          </div>
        </aside>

        <div className={styles.demoCanvas} data-demo-part="canvas">
          <div className={styles.artboards} data-demo-part="artboards">
            {artboardBlocks.map((artboard) => (
              <div
                className={`${styles.artboard} ${
                  artboard.selected ? styles.selectedArtboard : ''
                }`}
                data-artboard-layout={artboard.layout}
                key={artboard.id}
              >
                <div className={styles.artboardLabel}>
                  <span>{artboard.label} </span>
                  <span aria-hidden="true" className={styles.artboardStatus} />
                </div>
                <div className={styles.artboardSurface}>
                  <div aria-hidden="true" className={styles.compositionEyebrow} />
                  <div aria-hidden="true" className={styles.compositionTitle} />
                  <div aria-hidden="true" className={styles.compositionRule} />
                  <div aria-hidden="true" className={styles.compositionMedia} />
                  <div aria-hidden="true" className={styles.compositionCopy}>
                    <span />
                    <span />
                    <span />
                  </div>
                  <div aria-hidden="true" className={styles.compositionIndex} />

                  {artboard.selected ? (
                    <div
                      className={styles.selection}
                      data-agent-state={agentState}
                      data-demo-part="selection"
                      data-fragment-cell="selected-agent"
                    >
                      <span className={styles.selectionLabel}>
                        {landingCopy.demoSelection}{' '}
                      </span>
                      {['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(
                        (position) => (
                          <span
                            aria-hidden="true"
                            className={styles.selectionHandle}
                            data-handle={position}
                            key={position}
                          />
                        ),
                      )}
                      <span aria-hidden="true" className={styles.demoCursor} />
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>

        <aside
          className={styles.agentPanel}
          data-agent-state={agentState}
          data-demo-part="agent"
        >
          <div className={styles.agentHeading}>
            <span aria-hidden="true" className={styles.agentIndicator} />
            <span>{landingCopy.demoAgent} </span>
          </div>
          <div className={styles.agentActivity}>
            {agentActivity.map((activity) => (
              <div className={styles.activityRow} key={activity}>
                <span aria-hidden="true" className={styles.activityMark} />
                <span>{activity} </span>
              </div>
            ))}
          </div>
          <div aria-disabled="true" className={styles.demoComposer}>
            <span>{landingCopy.demoComposer} </span>
            <span aria-hidden="true" className={styles.composerGlyph} />
          </div>
          <div
            className={styles.variantRail}
            data-agent-state={agentState}
            data-demo-part="variants"
            data-lens-phase="separate-resolve"
          >
            <CrystalLens className={styles.demoLens} state={agentState} />
            {variantLabels.map((variant, index) => (
              <div
                className={styles.variantCard}
                data-agent-state={index === 1 ? agentState : undefined}
                data-variant-index={index}
                key={variant}
              >
                <span>{variant} </span>
                <span aria-hidden="true" className={styles.variantBlock} />
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

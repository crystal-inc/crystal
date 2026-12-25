import { Tooltip } from '@repo/ui-kit/overlays';
import { Ruler } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import type { BindingTarget, TokenValue } from '@repo/engine/tokens';
import { PANEL_TOGGLE_ACTIVE_CLASS } from '../components/PanelToggleButton';
import { useAutoLayoutCanvasPreview } from '../hooks/useAutoLayoutCanvasPreview';
import { Properties } from '../index';
import { FIELD_LABEL_CLASS } from './text/fieldLabel';
import {
  createTokenTypeForTarget,
  numberTokenValue,
} from '@/features/editor/core/values/binding';
import { TokenDraftField } from '@/features/editor/ui/values/binding/TokenDraftField';
import type { SizeLimitSelectionValues } from '@/features/editor/core/operations/autoLayoutSelection';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import {
  MIXED,
  isMixed,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';

type Axis = 'horizontal' | 'vertical';
type Bound = 'min' | 'max';

/** One clamp field: where its value lives, what it reads, how it binds. */
const LIMIT_FIELDS: readonly {
  axis: Axis;
  bound: Bound;
  key: keyof SizeLimitSelectionValues;
  label: string;
  ariaLabel: string;
  target: BindingTarget;
}[] = [
  {
    axis: 'horizontal',
    bound: 'min',
    key: 'minWidth',
    label: 'Min W',
    ariaLabel: 'Min width',
    target: { kind: 'transform', field: 'minWidth' },
  },
  {
    axis: 'horizontal',
    bound: 'max',
    key: 'maxWidth',
    label: 'Max W',
    ariaLabel: 'Max width',
    target: { kind: 'transform', field: 'maxWidth' },
  },
  {
    axis: 'vertical',
    bound: 'min',
    key: 'minHeight',
    label: 'Min H',
    ariaLabel: 'Min height',
    target: { kind: 'transform', field: 'minHeight' },
  },
  {
    axis: 'vertical',
    bound: 'max',
    key: 'maxHeight',
    label: 'Max H',
    ariaLabel: 'Max height',
    target: { kind: 'transform', field: 'maxHeight' },
  },
];

/** Whether any selected node already carries a clamp (or they disagree). */
export function hasSizeLimit(
  values: SizeLimitSelectionValues | null | undefined,
): boolean {
  return (
    values != null && LIMIT_FIELDS.some(({ key }) => values[key] !== undefined)
  );
}

/**
 * The min / max size toggle: an advanced control, so the fields stay
 * collapsed until asked for. Hover previews the current limits on canvas.
 */
export function SizeLimitsToggle({
  selection,
  open,
  onToggle,
}: {
  selection: PropertyPanelSelection;
  open: boolean;
  onToggle: () => void;
}) {
  const preview = useAutoLayoutCanvasPreview(selection);
  return (
    <Tooltip label='Min / max size' size='compact'>
      <ToolIconButton
        icon={<Ruler size={14} />}
        active={open}
        activeClassName=''
        showIndicator={false}
        onMouseEnter={() => preview.show({ kind: 'bounds' })}
        onMouseLeave={preview.clear}
        onFocus={() => preview.show({ kind: 'bounds' })}
        onBlur={preview.clear}
        aria-label='Toggle size limits'
        aria-pressed={open}
        className={cn(
          SECTION_HEADER_ACTION_CLASS,
          open && PANEL_TOGGLE_ACTIVE_CLASS,
        )}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      />
    </Tooltip>
  );
}

/** Min / max width and height clamps of the selected nodes, two by two. */
export function SizeLimitInputs({
  selection,
  values,
  onCommit,
}: {
  selection: PropertyPanelSelection;
  values: SizeLimitSelectionValues;
  onCommit: (axis: Axis, bound: Bound, value: number | undefined) => void;
}) {
  const preview = useAutoLayoutCanvasPreview(selection);
  // Same convention as the neighbouring sections: binding affordances address
  // the first selected id.
  const nodeId = selection.bindingNodeId;
  return (
    <Properties.Field>
      <Properties.Grid>
        {LIMIT_FIELDS.map(({ axis, bound, key, label, ariaLabel, target }) => (
          <SizeLimitInput
            key={key}
            label={label}
            ariaLabel={ariaLabel}
            value={values[key]}
            onCommit={(value) => onCommit(axis, bound, value)}
            onPreview={() => preview.show({ kind: 'bound', axis, bound })}
            onClearPreview={preview.clear}
            nodeId={nodeId}
            target={target}
          />
        ))}
      </Properties.Grid>
    </Properties.Field>
  );
}

/** A min/max clamp as a Token value of the field's type; none when unset or mixed. */
function sizeLimitTokenValue(
  target: BindingTarget | undefined,
  value: WithMixed<number | undefined>,
): TokenValue | null {
  if (!target || value === MIXED || value === undefined) return null;
  const type = createTokenTypeForTarget(target);
  return type === null ? null : numberTokenValue(type, value);
}

/** Optional non-negative numeric input for a min/max clamp. Empty ⇒ clears the
 *  clamp (commits `undefined`); a number sets it. Uses `useDraftEditor` so an
 *  empty field is a first-class "no clamp" state, not `0`.
 *
 *  A draft-editor field owns its own `<input>`, so its binding surfaces (the
 *  Token trigger, the bound Token pill, the right-click menu and the picker)
 *  come from `TokenDraftField`, as for line height and letter spacing. Without
 *  them a Token bound to `layout.minWidth` (right-click reaches all four
 *  whenever the layer is an auto-layout child) is written and then never shown. */
function SizeLimitInput({
  label,
  ariaLabel,
  value,
  onCommit,
  nodeId,
  target,
  onPreview,
  onClearPreview,
}: {
  label: string;
  ariaLabel: string;
  value: WithMixed<number | undefined>;
  onCommit: (v: number | undefined) => void;
  nodeId?: string;
  target?: BindingTarget;
  onPreview: () => void;
  onClearPreview: () => void;
}) {
  const mixed = isMixed(value);
  const { bindings } = useDraftEditor<
    WithMixed<number | undefined>,
    number | undefined
  >({
    external: value,
    format: (v) => (v === MIXED || v === undefined ? '' : String(v)),
    parse: (input) => {
      const t = input.trim();
      if (t === '') return { ok: true, value: undefined };
      const n = Number(t);
      if (!Number.isFinite(n) || n < 0)
        return { ok: false, error: 'Enter a positive number' };
      return { ok: true, value: n };
    },
    onCommit,
  });

  return (
    <div
      onMouseEnter={onPreview}
      onMouseLeave={onClearPreview}
      onFocus={onPreview}
      onBlur={onClearPreview}
    >
      <TokenDraftField
        nodeId={nodeId}
        target={target}
        fieldLabel={ariaLabel}
        label={<span className={FIELD_LABEL_CLASS}>{label}</span>}
        currentValue={sizeLimitTokenValue(target, value)}
        copyText={value === MIXED || value === undefined ? null : String(value)}
        renderInput={(inputClassName) => (
          <input
            {...bindings}
            aria-label={ariaLabel}
            placeholder={mixed ? 'Mixed' : '–'}
            inputMode='numeric'
            className={cn(
              'min-w-0 flex-1 border-none bg-transparent text-left text-control tabular-nums text-foreground outline-none',
              inputClassName,
            )}
          />
        )}
      />
    </div>
  );
}

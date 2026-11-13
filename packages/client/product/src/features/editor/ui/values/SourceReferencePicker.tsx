import { Tooltip } from '@repo/ui-kit/overlays';
import { Fragment, useState, type ReactNode } from 'react';
import type { SceneTarget } from '@repo/engine/scene';
import {
  asPureReference,
  parseSource,
  type TokenPropertyTarget,
  type TokenSourceGrammar,
} from '@repo/engine/tokens';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { TokenPicker } from '@/features/tokens/picker/components/TokenPicker';
import { insertTokenReference } from '@/features/editor/core/values/autocomplete/insertTokenReference';

/** The ordinary source input stays editable while its picker inserts references. */
export function SourceReferencePicker({
  source,
  sceneTarget,
  grammar,
  property,
  label,
  onChange,
  onClearReference,
  children,
}: {
  readonly source: string;
  readonly sceneTarget?: SceneTarget;
  readonly grammar: TokenSourceGrammar;
  readonly property: TokenPropertyTarget;
  readonly label: string;
  readonly onChange: (source: string) => void;
  readonly onClearReference: () => void;
  readonly children: ReactNode;
}) {
  const [sourceRevision, setSourceRevision] = useState(0);
  const [picker, setPicker] = useState<{
    readonly anchor: DOMRect;
    readonly trigger: HTMLButtonElement;
  } | null>(null);

  return (
    <div className='flex min-w-0 flex-1 items-center gap-1'>
      <Fragment key={sourceRevision}>{children}</Fragment>
      <Tooltip label='Use token reference'>
        <button
          type='button'
          className='flex size-4 shrink-0 items-center justify-center rounded-sm text-app-label-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
          aria-label={`Use token reference for ${label}`}
          onClick={(event) =>
            setPicker({
              anchor: event.currentTarget.getBoundingClientRect(),
              trigger: event.currentTarget,
            })
          }
        >
          <SelectPoint3d aria-hidden='true' size={12} strokeWidth={1.5} />
        </button>
      </Tooltip>
      {picker !== null && (
        <TokenPicker
          anchorRect={picker.anchor}
          triggerElement={picker.trigger}
          sceneTarget={sceneTarget}
          accepts={{ kind: 'source', property }}
          currentPath={asPureReference(source)}
          onPick={({ name }) => {
            const replaceValue =
              source.trim() === '' ||
              asPureReference(source) !== null ||
              parseSource(source, grammar).kind === 'literal';
            onChange(
              insertTokenReference(
                source,
                name,
                replaceValue ? { start: 0, end: source.length } : undefined,
              ),
            );
            // Selecting a source replaces any uncommitted text in the field.
            setSourceRevision((revision) => revision + 1);
            setPicker(null);
          }}
          onDetach={() => {
            onClearReference();
            setSourceRevision((revision) => revision + 1);
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}

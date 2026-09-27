import { useId, useState, type ReactNode } from 'react'
import { X } from '@repo/ui-kit/icons'
import { Select } from '@repo/ui-kit/inputs/Select'
import { InputRow } from '@repo/ui-kit/inputs/InputRow'
import { Toggle } from '@repo/ui-kit/inputs/Toggle'
import { Button } from '@repo/ui-kit/buttons/Button'
import { IconButton } from '@repo/ui-kit/buttons/IconButton'
import { useDraftEditor } from '@repo/ui-kit/hooks'
import { useComponentProperties } from '../hooks/useComponentProperties'
import { Properties } from '../index'

/** Labelled text field on the canonical InputRow shape — the panel's text-input
 *  primitive stand-in (no numeric scrub, so it's not a `PropertyInput`). */
function TextField({
  label,
  ariaLabel,
  value,
  onChange,
  onKeyDown,
  autoFocus,
  className,
}: {
  label?: string
  ariaLabel: string
  value: string
  onChange: (v: string) => void
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void
  autoFocus?: boolean
  className?: string
}): ReactNode {
  return (
    <InputRow className={className}>
      {label && <Properties.Label className="shrink-0">{label}</Properties.Label>}
      <input
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        className="min-w-0 flex-1 border-none bg-transparent text-label text-foreground outline-none"
      />
    </InputRow>
  )
}

/**
 * The persisted default-value field for a TEXT property already in the list.
 * Unlike the create-form `TextField` (transient local state, committed on a
 * button/Enter), this writes to the doc — so it commits the draft on blur/Enter
 * via `useDraftEditor` rather than firing a `doc.atomic` on every keystroke (N
 * chars would otherwise be N undo entries).
 */
function DefaultTextField({
  ariaLabel,
  value,
  onCommit,
  className,
}: {
  ariaLabel: string
  value: string
  onCommit: (v: string) => void
  className?: string
}): ReactNode {
  const { bindings } = useDraftEditor<string>({ external: value, onCommit })
  return (
    <InputRow className={className}>
      <input
        aria-label={ariaLabel}
        {...bindings}
        className="min-w-0 flex-1 border-none bg-transparent text-label text-foreground outline-none"
      />
    </InputRow>
  )
}

/**
 * The component-property authoring editor, shown on a selected component SET.
 * Lists the set's typed properties (BOOLEAN + INSTANCE_SWAP) and offers
 * "+ Boolean property" / "+ Instance-swap property" affordances — the "create
 * property" UX. Create / edit-default / delete each route through
 * `core/operations` (`doc.atomic`), so every change is one undo step. Delete
 * CASCADES (strips dangling refs + instance values) in the op layer.
 */
export function ComponentPropertiesEditor({ setId }: { setId: string }) {
  const defaultOnInputId = useId()
  const data = useComponentProperties(setId)
  const [open, setOpen] = useState<null | 'boolean' | 'text' | 'instanceSwap'>(null)
  const [name, setName] = useState('')
  const [defaultOn, setDefaultOn] = useState(true)
  const [defaultText, setDefaultText] = useState('')
  const [targetSetId, setTargetSetId] = useState('')

  if (!data) return null

  const nameById = new Map(data.componentSets.map((s) => [s.id, s.name]))

  const reset = () => {
    setName('')
    setDefaultOn(true)
    setDefaultText('')
    setTargetSetId('')
    setOpen(null)
  }

  const submitBoolean = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    void data.addBoolean(trimmed, defaultOn)
    reset()
  }

  const submitText = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    void data.addText(trimmed, defaultText)
    reset()
  }

  const submitSwap = () => {
    const trimmed = name.trim()
    if (!trimmed || !targetSetId) return
    void data.addInstanceSwap(trimmed, targetSetId)
    reset()
  }

  return (
    <Properties.Section label="Properties">
      <Properties.Stack>
        {data.properties.map((def) => (
          <Properties.Field
            key={def.id}
            gutter={
              <IconButton
                icon={X}
                variant="compact"
                ariaLabel={`Delete ${def.name}`}
                title={`Delete ${def.name}`}
                onClick={() => data.removeProperty(def.id)}
              />
            }
          >
            <div className="flex items-center gap-1.5">
              <span className="flex-1 truncate text-label text-foreground">{def.name}</span>
              {def.type === 'boolean' && (
                <Toggle
                  aria-label={`${def.name} default`}
                  checked={def.defaultValue === true}
                  onChange={(checked) => data.editProperty(def.id, { defaultValue: checked })}
                />
              )}
              {def.type === 'text' && (
                <DefaultTextField
                  className="w-28"
                  ariaLabel={`${def.name} default`}
                  value={typeof def.defaultValue === 'string' ? def.defaultValue : ''}
                  onCommit={(v) => data.editProperty(def.id, { defaultValue: v })}
                />
              )}
              {def.type === 'instanceSwap' && (
                <span className="truncate text-label text-foreground-muted">
                  {typeof def.defaultValue === 'string'
                    ? (nameById.get(def.defaultValue) ?? 'Component')
                    : 'Component'}
                </span>
              )}
            </div>
          </Properties.Field>
        ))}

        {open === 'boolean' && (
          <div className="flex flex-col gap-0.5">
            <TextField
              label="Name"
              ariaLabel="Property name"
              value={name}
              onChange={setName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitBoolean()
              }}
              autoFocus
            />
            <div className="flex items-center gap-1.5">
              <Toggle
                id={defaultOnInputId}
                aria-label="Default value"
                checked={defaultOn}
                onChange={setDefaultOn}
              />
              <Properties.Label htmlFor={defaultOnInputId} className="cursor-pointer">
                Default on
              </Properties.Label>
            </div>
            <div className="flex gap-1.5">
              <Button variant="ghost" onClick={submitBoolean}>
                Create
              </Button>
              <Button variant="ghost" onClick={reset}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {open === 'text' && (
          <div className="flex flex-col gap-0.5">
            <TextField
              label="Name"
              ariaLabel="Text property name"
              value={name}
              onChange={setName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitText()
              }}
              autoFocus
            />
            <TextField
              label="Default"
              ariaLabel="Default value"
              value={defaultText}
              onChange={setDefaultText}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitText()
              }}
            />
            <div className="flex gap-1.5">
              <Button variant="ghost" onClick={submitText}>
                Create
              </Button>
              <Button variant="ghost" onClick={reset}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {open === 'instanceSwap' && (
          <div className="flex flex-col gap-0.5">
            <TextField
              label="Name"
              ariaLabel="Swap property name"
              value={name}
              onChange={setName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitSwap()
              }}
              autoFocus
            />
            <Properties.Row label="Default">
              <Select
                aria-label="Default target component"
                value={targetSetId}
                onChange={setTargetSetId}
                options={[
                  { value: '', label: 'Select a component…' },
                  ...data.componentSets.map((s) => ({ value: s.id, label: s.name })),
                ]}
                className="ml-2 flex-1"
              />
            </Properties.Row>
            <div className="flex gap-1.5">
              <Button variant="ghost" disabled={!targetSetId} onClick={submitSwap}>
                Create
              </Button>
              <Button variant="ghost" onClick={reset}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {open === null && (
          <div className="flex flex-col gap-0.5">
            <Button variant="ghost" className="justify-start" onClick={() => setOpen('boolean')}>
              + Boolean property
            </Button>
            <Button variant="ghost" className="justify-start" onClick={() => setOpen('text')}>
              + Text property
            </Button>
            {data.componentSets.length > 0 && (
              <Button
                variant="ghost"
                className="justify-start"
                onClick={() => setOpen('instanceSwap')}
              >
                + Instance-swap property
              </Button>
            )}
          </div>
        )}
      </Properties.Stack>
    </Properties.Section>
  )
}

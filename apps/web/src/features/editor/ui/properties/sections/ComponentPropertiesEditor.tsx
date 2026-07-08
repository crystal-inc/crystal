import { useState } from 'react'
import { Select } from '@repo/ui-kit/inputs/Select'
import { useComponentProperties } from '../hooks/useComponentProperties'
import { Properties } from '../index'

/**
 * The component-property authoring editor, shown on a selected component SET.
 * Lists the set's typed properties (BOOLEAN + INSTANCE_SWAP) and offers
 * "+ Boolean property" / "+ Instance-swap property" affordances — the "create
 * property" UX. Create / edit-default / delete each route through
 * `core/operations` (`doc.atomic`), so every change is one undo step. Delete
 * CASCADES (strips dangling refs + instance values) in the op layer.
 */
export function ComponentPropertiesEditor({ setId }: { setId: string }) {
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
      <Properties.Stack gap="1">
        {data.properties.map((def) => (
          <div key={def.id} className="flex items-center gap-2">
            <span className="flex-1 truncate text-[11px] text-foreground">{def.name}</span>
            {def.type === 'boolean' && (
              <input
                type="checkbox"
                aria-label={`${def.name} default`}
                checked={def.defaultValue === true}
                onChange={(e) => data.editProperty(def.id, { defaultValue: e.target.checked })}
              />
            )}
            {def.type === 'text' && (
              <input
                aria-label={`${def.name} default`}
                value={typeof def.defaultValue === 'string' ? def.defaultValue : ''}
                onChange={(e) => data.editProperty(def.id, { defaultValue: e.target.value })}
                className="w-24 rounded bg-[var(--panel-input-bg)] px-1.5 py-0.5 text-[10px] text-foreground outline-none"
              />
            )}
            {def.type === 'instanceSwap' && (
              <span className="truncate text-[10px] text-foreground-muted">
                {typeof def.defaultValue === 'string'
                  ? (nameById.get(def.defaultValue) ?? 'Component')
                  : 'Component'}
              </span>
            )}
            <button
              type="button"
              aria-label={`Delete ${def.name}`}
              className="text-[11px] text-foreground-muted transition-colors hover:text-foreground"
              onClick={() => data.removeProperty(def.id)}
            >
              ✕
            </button>
          </div>
        ))}

        {open === 'boolean' && (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-[11px]">
              <span className="text-foreground-muted">Name</span>
              <input
                aria-label="Property name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitBoolean()
                }}
                className="flex-1 rounded bg-[var(--panel-input-bg)] px-1.5 py-0.5 text-foreground outline-none"
                autoFocus
              />
            </label>
            <label className="flex items-center gap-2 text-[11px] text-foreground-muted">
              <input
                type="checkbox"
                aria-label="Default value"
                checked={defaultOn}
                onChange={(e) => setDefaultOn(e.target.checked)}
              />
              <span>Default on</span>
            </label>
            <div className="flex gap-3">
              <button
                type="button"
                className="text-[11px] text-foreground-muted transition-colors hover:text-foreground"
                onClick={submitBoolean}
              >
                Create
              </button>
              <button
                type="button"
                className="text-[11px] text-foreground-muted transition-colors hover:text-foreground"
                onClick={reset}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {open === 'text' && (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-[11px]">
              <span className="text-foreground-muted">Name</span>
              <input
                aria-label="Text property name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitText()
                }}
                className="flex-1 rounded bg-[var(--panel-input-bg)] px-1.5 py-0.5 text-foreground outline-none"
                autoFocus
              />
            </label>
            <label className="flex items-center gap-2 text-[11px]">
              <span className="text-foreground-muted">Default</span>
              <input
                aria-label="Default value"
                value={defaultText}
                onChange={(e) => setDefaultText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitText()
                }}
                className="flex-1 rounded bg-[var(--panel-input-bg)] px-1.5 py-0.5 text-foreground outline-none"
              />
            </label>
            <div className="flex gap-3">
              <button
                type="button"
                className="text-[11px] text-foreground-muted transition-colors hover:text-foreground"
                onClick={submitText}
              >
                Create
              </button>
              <button
                type="button"
                className="text-[11px] text-foreground-muted transition-colors hover:text-foreground"
                onClick={reset}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {open === 'instanceSwap' && (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-[11px]">
              <span className="text-foreground-muted">Name</span>
              <input
                aria-label="Swap property name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitSwap()
                }}
                className="flex-1 rounded bg-[var(--panel-input-bg)] px-1.5 py-0.5 text-foreground outline-none"
                autoFocus
              />
            </label>
            <label className="flex items-center gap-2 text-[11px]">
              <span className="text-foreground-muted">Default</span>
              <Select
                aria-label="Default target component"
                value={targetSetId}
                onChange={setTargetSetId}
                options={[
                  { value: '', label: 'Select a component…' },
                  ...data.componentSets.map((s) => ({ value: s.id, label: s.name })),
                ]}
                className="flex-1"
              />
            </label>
            <div className="flex gap-3">
              <button
                type="button"
                className="text-[11px] text-foreground-muted transition-colors hover:text-foreground disabled:opacity-40"
                disabled={!targetSetId}
                onClick={submitSwap}
              >
                Create
              </button>
              <button
                type="button"
                className="text-[11px] text-foreground-muted transition-colors hover:text-foreground"
                onClick={reset}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {open === null && (
          <div className="flex flex-col gap-1">
            <button
              type="button"
              className="text-left text-[11px] text-foreground-muted transition-colors hover:text-foreground"
              onClick={() => setOpen('boolean')}
            >
              + Boolean property
            </button>
            <button
              type="button"
              className="text-left text-[11px] text-foreground-muted transition-colors hover:text-foreground"
              onClick={() => setOpen('text')}
            >
              + Text property
            </button>
            {data.componentSets.length > 0 && (
              <button
                type="button"
                className="text-left text-[11px] text-foreground-muted transition-colors hover:text-foreground"
                onClick={() => setOpen('instanceSwap')}
              >
                + Instance-swap property
              </button>
            )}
          </div>
        )}
      </Properties.Stack>
    </Properties.Section>
  )
}

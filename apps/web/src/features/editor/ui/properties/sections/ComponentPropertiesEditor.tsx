import { useState } from 'react'
import { useComponentProperties } from '../hooks/useComponentProperties'
import { Properties } from '../index'

/**
 * The component-property authoring editor, shown on a selected component SET.
 * Lists the set's typed properties (BOOLEAN today) and offers a "+ Boolean
 * property" affordance — the "create property" UX. Create / edit-default /
 * delete each route through `core/operations` (`doc.atomic`), so every change is
 * one undo step. Delete CASCADES (strips dangling refs + instance values) in the
 * op layer.
 */
export function ComponentPropertiesEditor({ setId }: { setId: string }) {
  const data = useComponentProperties(setId)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [defaultOn, setDefaultOn] = useState(true)

  if (!data) return null

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    void data.addBoolean(trimmed, defaultOn)
    setName('')
    setDefaultOn(true)
    setOpen(false)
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

        {open ? (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-[11px]">
              <span className="text-foreground-muted">Name</span>
              <input
                aria-label="Property name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submit()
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
                onClick={submit}
              >
                Create
              </button>
              <button
                type="button"
                className="text-[11px] text-foreground-muted transition-colors hover:text-foreground"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="text-left text-[11px] text-foreground-muted transition-colors hover:text-foreground"
            onClick={() => setOpen(true)}
          >
            + Boolean property
          </button>
        )}
      </Properties.Stack>
    </Properties.Section>
  )
}

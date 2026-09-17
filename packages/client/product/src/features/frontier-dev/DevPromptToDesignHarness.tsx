import { useRef, useState, type FormEvent } from 'react'
import { notify } from '@repo/ui-kit/feedback/notify'
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext'
import { generateAndApplyDevDesign } from './generateAndApplyDevDesign'

export const FRONTIER_DEV_PROMPT_TO_DESIGN_MARKER =
  '__FRONTIER_DEV_PROMPT_TO_DESIGN_V1__' as const

export function DevPromptToDesignHarness() {
  const doc = useWorkspaceDoc()
  const inFlight = useRef(false)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const normalizedPrompt = prompt.trim()
    if (normalizedPrompt.length === 0 || inFlight.current) return

    inFlight.current = true
    setBusy(true)
    try {
      await generateAndApplyDevDesign(doc, normalizedPrompt)
    } catch (error) {
      notify('Generation failed', { error: true })
      console.error('Prompt-to-design generation failed', error)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <form
      aria-label='Prompt to design'
      className='pointer-events-auto flex w-[min(520px,calc(100vw-32px))] items-center gap-2 rounded-2xl bg-editor-surface p-2 [box-shadow:var(--editor-surface-shadow)]'
      data-frontier-dev-marker={FRONTIER_DEV_PROMPT_TO_DESIGN_MARKER}
      onSubmit={(event) => void handleSubmit(event)}
    >
      <input
        aria-label='Design prompt'
        autoComplete='off'
        className='h-9 min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 text-label text-foreground outline-none placeholder:text-foreground-muted focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-wait disabled:opacity-70'
        disabled={busy}
        onChange={(event) => setPrompt(event.currentTarget.value)}
        placeholder='Describe a design'
        type='text'
        value={prompt}
      />
      <button
        className='h-9 shrink-0 rounded-xl bg-primary px-4 text-label font-medium text-primary-foreground transition-[background-color,transform,opacity] hover:bg-primary/90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50'
        disabled={busy || prompt.trim().length === 0}
        type='submit'
      >
        {busy ? 'Generating…' : 'Generate'}
      </button>
    </form>
  )
}

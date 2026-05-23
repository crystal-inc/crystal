import { Loader2, Check, Circle, Square, AlertCircle, Sparkles } from 'lucide-react'
import type { AgentEvent } from '@repo/ai'
import { Glass } from '@repo/ui-kit/containers/Glass'
import { cn } from '@repo/ui-kit/utils/cn'
import { useAiAgent } from '@/features/editor/core/hooks'

type PlanningEvent = Extract<AgentEvent, { type: 'planning' }>

function derive(events: AgentEvent[]) {
  let stages: PlanningEvent['stages'] = []
  const completed = new Set<number>()
  let activeStage = -1
  const narration: string[] = []
  let error: string | null = null
  for (const e of events) {
    if (e.type === 'planning') stages = e.stages
    else if (e.type === 'stage-start') activeStage = e.index
    else if (e.type === 'stage-complete') completed.add(e.index)
    else if (e.type === 'text') narration.push(e.text)
    else if (e.type === 'error') error = e.message
  }
  return { stages, completed, activeStage, narration, error }
}

/**
 * Glass card above the toolbar that streams the agent's plan → per-stage
 * status → narration → errors, with a Stop button while running. Presentational
 * only — reads run state from `useAiAgent`.
 */
export function AgentResponsePanel() {
  const { status, events, stop } = useAiAgent()
  if (status === 'idle' && events.length === 0) return null

  const { stages, completed, activeStage, narration, error } = derive(events)
  const running = status === 'running'

  return (
    <Glass>
      <div className="w-full rounded-2xl p-3 flex flex-col gap-2 text-sm">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-ai font-medium">
            <Sparkles size={14} strokeWidth={2} />
            {running ? 'Working…' : status === 'error' ? 'Stopped' : 'Done'}
          </span>
          {running && (
            <button
              type="button"
              onClick={stop}
              title="Stop"
              className="flex items-center gap-1 rounded-full px-2 py-1 text-xs text-foreground-secondary hover:bg-surface-hover transition-colors duration-200 cursor-pointer"
            >
              <Square size={11} strokeWidth={2.5} />
              Stop
            </button>
          )}
        </div>

        {stages.length > 0 && (
          <ul className="flex flex-col gap-1">
            {stages.map((stage, i) => {
              const done = completed.has(i)
              const active = !done && i === activeStage
              return (
                <li key={i} className="flex items-center gap-2 text-foreground-secondary">
                  {done ? (
                    <Check size={13} strokeWidth={2.5} className="text-ai shrink-0" />
                  ) : active ? (
                    <Loader2 size={13} strokeWidth={2.5} className="text-ai shrink-0 animate-spin" />
                  ) : (
                    <Circle size={13} strokeWidth={2} className="text-foreground-muted shrink-0" />
                  )}
                  <span className={cn('truncate', done && 'text-foreground')}>{stage.goal}</span>
                </li>
              )
            })}
          </ul>
        )}

        {narration.length > 0 && (
          <p className="text-foreground-secondary leading-snug">{narration[narration.length - 1]}</p>
        )}

        {error && (
          <p className="flex items-center gap-1.5 text-foreground-muted">
            <AlertCircle size={13} strokeWidth={2} className="shrink-0" />
            {error}
          </p>
        )}
      </div>
    </Glass>
  )
}

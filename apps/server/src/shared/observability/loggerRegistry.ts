import type { Logger } from 'pino'
import type { LogLevel } from '../config/env'

/**
 * Per-module log-level control layered on the one root logger.
 *
 * `LOG_LEVEL` is the global DEFAULT every module inherits; a module can run louder or quieter by
 * giving it a baseline in `MODULE_LOG_LEVELS` (code, e.g. `{ capture: 'debug' }`) — so "debug
 * capture while auth stays quiet" is a per-module level, not a global flip. It's a default, NOT a
 * hard floor: a module override may sit below `LOG_LEVEL` (more verbose). Levels are mutable at
 * runtime (`setLevel`), which the SIGUSR2 handler / a future admin endpoint use to change verbosity
 * live without a redeploy.
 *
 * Two ways to get a module logger:
 *  - `forModule(name)` — a long-lived child off the root (cached), for module-scoped logging outside
 *    a request (boot, background work).
 *  - `child(reqLog, name)` — a per-request child that INHERITS the request logger's bindings
 *    (`reqId`) and adds `module`, read at the module's current level. Not cached (one per request),
 *    so a level change applies to subsequent requests.
 */
export interface LoggerRegistry {
  readonly root: Logger
  forModule(module: string): Logger
  child(requestLogger: Logger, module: string): Logger
  levelFor(module: string): LogLevel
  /** Set a level live. With no `module` (or `'*'`) sets the ROOT/global level. */
  setLevel(level: LogLevel, module?: string): void
  /** Current per-module overrides (for the runtime handler to report). */
  levels(): Record<string, LogLevel>
}

export function createLoggerRegistry(
  root: Logger,
  overrides: Record<string, LogLevel> = {},
): LoggerRegistry {
  const moduleLevels = new Map<string, LogLevel>(Object.entries(overrides))
  // Cached long-lived module children, so a runtime level change can mutate the live instance.
  const moduleChildren = new Map<string, Logger>()

  const levelFor = (module: string): LogLevel =>
    moduleLevels.get(module) ?? (root.level as LogLevel)

  return {
    root,
    levelFor,

    forModule(module) {
      let child = moduleChildren.get(module)
      if (!child) {
        child = root.child({ module }, { level: levelFor(module) })
        moduleChildren.set(module, child)
      }
      return child
    },

    child(requestLogger, module) {
      return requestLogger.child({ module }, { level: levelFor(module) })
    },

    setLevel(level, module) {
      if (!module || module === '*') {
        root.level = level
        // Cached children WITHOUT an explicit override track the root — move them too.
        for (const [name, child] of moduleChildren) {
          if (!moduleLevels.has(name)) child.level = level
        }
        return
      }
      moduleLevels.set(module, level)
      const child = moduleChildren.get(module)
      if (child) child.level = level
    },

    levels() {
      return Object.fromEntries(moduleLevels)
    },
  }
}

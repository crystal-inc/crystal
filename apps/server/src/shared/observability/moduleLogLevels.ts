import type { LogLevel } from '../config/env'

/**
 * Per-module log-level baselines, layered on the global `LOG_LEVEL` default. Empty → every module
 * follows `LOG_LEVEL`. Set a subsystem's baseline when it should differ, e.g.:
 *
 *   export const MODULE_LOG_LEVELS = { capture: 'debug', auth: 'warn' } satisfies Record<string, LogLevel>
 *
 * Baseline only — live tuning is the runtime path: SIGUSR2 for the global level,
 * `LoggerRegistry.setLevel(level, module)` for per-module.
 */
export const MODULE_LOG_LEVELS: Record<string, LogLevel> = {}

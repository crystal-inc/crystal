import type { AwilixContainer } from 'awilix'

/** Each feature exports one of these to wire its ports -> adapters into the root container. */
export type ModuleRegistration = (container: AwilixContainer) => void

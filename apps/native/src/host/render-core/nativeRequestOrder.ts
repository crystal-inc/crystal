import { nextHostGeneration } from './nativeHostGeneration';
import type { NativeInvokeOverlap } from './NativeInvokeQueue';
import {
  MAX_BATCH_BYTES,
  NativeResourceBatch,
  RESOURCE_KINDS,
} from './nativeResourceBatch';

/** The shell runs numbered requests of one host in the order of their numbers. */
const ORDER_HEADER = 'x-crystal-request-order';

/** Requests the shell orders by number (`request_order.rs` holds the same list). */
const NUMBERED_COMMANDS: ReadonlySet<string> = new Set([
  ...Object.keys(RESOURCE_KINDS),
  'register_resources',
  'resize_surface',
  'set_canvas_output_rect',
  'set_canvas_active',
  'frame_commit',
  'read_presentation_state',
  'claim_canvas_resource_budget',
  'read_canvas_resource_budget',
  'set_canvas_resource_budget',
]);

/**
 * Total state: a newer one replaces the one still waiting, so only one is ever
 * on the way. A pan or a window drag would otherwise queue up in the shell.
 */
const ONE_ON_THE_WAY: ReadonlySet<string> = new Set([
  'frame_commit',
  'resize_surface',
  'set_canvas_output_rect',
]);

/** Past this, what waits is gathered again instead of crossing piece by piece. */
const MAX_ON_THE_WAY = 16;

export interface NativeRequest {
  readonly command: string;
  readonly args: unknown;
}

function isNumbered({ command, args }: NativeRequest): boolean {
  // Letting the canvas go needs the ticket its activation answers with.
  if (command === 'set_canvas_active')
    return (args as { active: boolean }).active;
  return NUMBERED_COMMANDS.has(command);
}

const resourceBytes = ({ args }: NativeRequest): number =>
  args instanceof NativeResourceBatch ? args.byteLength : 0;

/**
 * Which requests may leave while earlier ones are still unanswered. An answer
 * needs free turns of the page's thread, and a file opens with that thread
 * busy: waiting for each one spreads the first picture over all of them.
 */
export class NativeRequestOrder implements NativeInvokeOverlap {
  private readonly host = nextHostGeneration();
  private next = 0;

  mayFollow(
    request: NativeRequest,
    onTheWay: readonly NativeRequest[],
  ): boolean {
    if (!isNumbered(request) || !onTheWay.every(isNumbered)) return false;
    if (onTheWay.length >= MAX_ON_THE_WAY) return false;
    if (ONE_ON_THE_WAY.has(request.command))
      return onTheWay.every(({ command }) => command !== request.command);
    const bytes = resourceBytes(request);
    return (
      bytes === 0 ||
      onTheWay.reduce((sum, other) => sum + resourceBytes(other), bytes) <=
        MAX_BATCH_BYTES
    );
  }

  gathers(command: string): boolean {
    return command in RESOURCE_KINDS;
  }

  /** The number a request leaves with; none for one that travels alone. */
  headers(request: NativeRequest): Record<string, string> | undefined {
    return isNumbered(request)
      ? { [ORDER_HEADER]: `${this.host}:${this.next++}` }
      : undefined;
  }

  /** For the last request of this host: the shell refuses what still waits. */
  end(): Record<string, string> {
    return { [ORDER_HEADER]: `${this.host}:end` };
  }
}

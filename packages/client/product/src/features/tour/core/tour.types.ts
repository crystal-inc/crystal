import type { ProductCapability, TourTrack } from '@repo/api-contracts';
import type { Placement } from '@repo/ui-kit/overlays';

/** Who a tour is for, read when it starts. */
export interface TourAccount {
  hasCapability(capability: ProductCapability): boolean;
  /** A design agent can run here: Crystal AI or this device's own agent. */
  readonly deviceAgent: boolean;
}

export interface TourStep {
  readonly id: string;
  /** Selector of the element the step points at; the step waits until one is on screen. */
  readonly anchor: string;
  readonly title: string;
  readonly body: string;
  readonly placement?: Placement;
  /**
   * An action step: it moves on by itself once this returns true, also when it already is
   * true as the step comes up. A step without it moves on with Next, or with a click on its
   * element, which then does nothing else.
   */
  readonly useDone?: () => boolean;
  readonly appliesTo?: (account: TourAccount) => boolean;
}

export interface TourDefinition {
  readonly track: TourTrack;
  /** Ascending within a track; the intro is release 1. */
  readonly release: number;
  readonly steps: readonly TourStep[];
  readonly appliesTo?: (account: TourAccount) => boolean;
}

export interface TourDefinitions {
  /** The whole tour, for an account that has seen none of it. */
  readonly intro: TourDefinition;
  /** Later releases; an account past the intro meets only the newest one it can use. */
  readonly announcements: readonly TourDefinition[];
}

/** A tour to run: the steps this account can use, and the release finishing it records. */
export interface TourRun {
  readonly track: TourTrack;
  readonly release: number;
  readonly steps: readonly TourStep[];
}

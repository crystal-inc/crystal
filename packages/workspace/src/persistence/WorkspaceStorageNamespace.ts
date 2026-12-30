import type { WorkspaceStorageBinding } from './types';
export interface WorkspaceReservation {
  readonly libraryId: string;
  readonly workspaceId: string;
  readonly attemptId: string;
  readonly token: string;
}
export type WorkspaceReservationState = 'reserved' | 'populated' | 'published';
export interface WorkspaceStorageNamespace {
  readonly libraryId: string;
  forDocument(
    workspaceId: string,
    openingUpdateLimit?: number,
  ): WorkspaceStorageBinding;
  reserve(
    workspaceId: string,
    attemptId: string,
  ): Promise<WorkspaceReservation>;
  inspect(
    reservation: WorkspaceReservation,
  ): Promise<WorkspaceReservationState>;
  restartReserved(reservation: WorkspaceReservation): Promise<void>;
  markPopulated(reservation: WorkspaceReservation): Promise<void>;
  markPublished(reservation: WorkspaceReservation): Promise<void>;
  releaseOwned(reservation: WorkspaceReservation): Promise<void>;
}

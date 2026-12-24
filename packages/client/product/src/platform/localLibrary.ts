import type {
  WorkspaceJournal,
  WorkspaceStorageNamespace,
  KeyedValueStore,
} from '@repo/workspace/persistence';
export interface LocalLibraryHandle {
  readonly libraryId: string;
  readonly accountId: string;
  readonly journal: WorkspaceJournal;
  readonly storage: WorkspaceStorageNamespace;
  readonly values: KeyedValueStore;
  /** Newer hosts also report the persisted size with the admission result. */
  assertCanOpenDocument(workspaceId: string): Promise<number | void>;
  close(): Promise<void>;
  reveal(): Promise<void>;
}
export interface LocalLibraryRecoveryCopy {
  readonly copyId: string;
  readonly createdAtMs: number;
  readonly sequence: string;
  readonly schemaVersion: number;
}
export interface LocalLibraryHost {
  readonly recovery?: {
    listCopies(
      accountId: string,
      libraryId: string,
    ): Promise<readonly LocalLibraryRecoveryCopy[]>;
    restoreCopy(
      accountId: string,
      libraryId: string,
      copyId: string,
      attemptId: string,
    ): Promise<LocalLibraryHandle>;
    reveal(accountId: string, libraryId: string): Promise<void>;
  };
  verifyAccount(input: {
    accountId: string;
    authorization: Readonly<Record<string, string>>;
    epoch: string;
  }): Promise<void>;
  open(accountId: string, libraryId?: string): Promise<LocalLibraryHandle>;
}

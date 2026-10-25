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
  completeMigration?(sourceId: string, revision: string): Promise<void>;
  assertCanOpenDocument(workspaceId: string): Promise<void>;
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
  createMigration?(
    accountId: string,
    sourceId: string,
    revision: string,
  ): Promise<LocalLibraryHandle>;
  verifyAccount(input: {
    accountId: string;
    authorization: Readonly<Record<string, string>>;
    epoch: string;
  }): Promise<void>;
  open(accountId: string, libraryId?: string): Promise<LocalLibraryHandle>;
}

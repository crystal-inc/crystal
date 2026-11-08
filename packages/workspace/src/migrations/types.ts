/** A step consumes and produces one complete snapshot of the registry's format. */
export interface DocumentMigration {
  readonly id: string;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly migrate: (source: Uint8Array) => Uint8Array;
}

export interface DocumentMigrationRegistry {
  readonly family: string;
  readonly minimumVersion: number;
  readonly currentVersion: number;
  readonly steps: readonly DocumentMigration[];
}

/** Read-only inspection belongs to the format owner, never the editor runtime. */
export interface DocumentMigrationFormat {
  readonly readVersion: (snapshot: Uint8Array) => number;
}

export interface DocumentMigrationResult {
  readonly bytes: Uint8Array;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly appliedMigrationIds: readonly string[];
}

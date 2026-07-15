import type {
  DocumentFormatVersion,
  DocumentSnapshot,
} from '../document.types'

export interface DocumentMigration {
  readonly from: DocumentFormatVersion
  readonly to: DocumentFormatVersion
  migrate(snapshot: DocumentSnapshot): Promise<DocumentSnapshot>
}

/** Versioning seam for persisted documents. Today its migration registry is empty. */
export interface DocumentProtocolPort {
  currentVersion(): DocumentFormatVersion
  migrateToCurrent(snapshot: DocumentSnapshot): Promise<DocumentSnapshot>
}

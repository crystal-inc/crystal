/**
 * Comment threads pinned to a page: the vocabulary of the `comments` root.
 * A thread is anchored to a node (following it) or to a point of the page.
 */

/** Where a thread is pinned. Coordinates are in the page's world space. */
export type CommentAnchor =
  | {
      readonly kind: 'node';
      readonly pageId: string;
      readonly nodeId: string;
      /** The pin's offset from the node's world bounds origin. */
      readonly offsetX: number;
      readonly offsetY: number;
      /** Where the pin was placed, used once the node is gone. */
      readonly fallbackX: number;
      readonly fallbackY: number;
    }
  | {
      readonly kind: 'point';
      readonly pageId: string;
      readonly x: number;
      readonly y: number;
    };

export type CommentAuthor =
  | {
      readonly kind: 'person';
      readonly accountId: string;
      readonly name: string;
    }
  | { readonly kind: 'agent' };

export type CommentHandoffStatus =
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

/** A thread handed to the agent: the turn working on it and how it went. */
export interface CommentHandoff {
  readonly sessionId: string;
  readonly turnId: string;
  readonly status: CommentHandoffStatus;
}

export interface CommentMessage {
  readonly id: string;
  readonly author: CommentAuthor;
  readonly body: string;
  readonly createdAt: number;
  readonly editedAt?: number;
  readonly deleted?: true;
  readonly handoff?: CommentHandoff;
}

export type CommentThreadStatus = 'open' | 'resolved';

export interface CommentThread {
  readonly id: string;
  readonly anchor: CommentAnchor;
  readonly createdAt: number;
  readonly createdBy: CommentAuthor;
  readonly status: CommentThreadStatus;
  readonly resolvedAt?: number;
  readonly resolvedBy?: CommentAuthor;
  /** Oldest first: by `createdAt`, then id. */
  readonly messages: readonly CommentMessage[];
}

/** Longest message body, in UTF-16 code units, after trimming. */
export const MAX_COMMENT_BODY_LENGTH = 4000;

export type CommentValidationCode =
  | 'empty'
  | 'too-long'
  | 'anchor'
  | 'not-author'
  | 'missing';

export class CommentValidationError extends Error {
  readonly code: CommentValidationCode;
  constructor(code: CommentValidationCode, message: string) {
    super(message);
    this.name = 'CommentValidationError';
    this.code = code;
  }
}

/**
 * Top-level identity aliases for @repo/workspace. Kept here (not in surface/)
 * because UserId is used in places that don't go through the surface contract
 * (presence/awareness internals, undo attribution, multiplayer cursors).
 */

/** Identifier of a user within a workspace session. Alias for string. */
export type UserId = string;

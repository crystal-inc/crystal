export interface D1ResultLike {
  readonly success: boolean;
  readonly meta: {
    readonly changes: number;
  };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  run(): Promise<D1ResultLike>;
}

export interface D1DatabaseLike {
  batch(statements: D1PreparedStatementLike[]): Promise<D1ResultLike[]>;
  prepare(query: string): D1PreparedStatementLike;
}

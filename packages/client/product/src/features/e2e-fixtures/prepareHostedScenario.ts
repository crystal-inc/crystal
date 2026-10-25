import type { WorkspaceDoc, WorkspaceRef } from '@repo/workspace';
/** Cloud fixture setup borrows the ordinary application document service and its one outbox. */
export async function prepareHostedScenario(input: {
  reference: WorkspaceRef;
  documents: {
    open(
      ref: WorkspaceRef,
      signal: AbortSignal,
    ): Promise<{ doc: WorkspaceDoc; close(): Promise<void> }>;
  };
  register(): Promise<void>;
  populate(doc: WorkspaceDoc): Promise<void>;
  waitForPending(doc: WorkspaceDoc): Promise<void>;
  assertCurrent(): void;
}) {
  await input.register();
  input.assertCurrent();
  const opened = await input.documents.open(
    input.reference,
    new AbortController().signal,
  );
  try {
    input.assertCurrent();
    await input.populate(opened.doc);
    await opened.doc.flushPersistence();
    await input.waitForPending(opened.doc);
    input.assertCurrent();
  } finally {
    await opened.close();
  }
}

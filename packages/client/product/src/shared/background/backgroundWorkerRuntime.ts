import type { BackgroundTask } from './backgroundTask';
import type { BackgroundReply, BackgroundRequest } from './backgroundProtocol';

/**
 * What the background worker does with a request: run the named task and
 * answer its output (moving the buffers it names), or why it failed. A
 * cancelled run is aborted and answers nothing.
 */
export function createBackgroundWorkerRuntime(
  tasks: readonly BackgroundTask<never, unknown, unknown>[],
  post: (reply: BackgroundReply, transfer: Transferable[]) => void,
) {
  const byName = new Map(tasks.map((task) => [task.name, task]));
  const running = new Map<number, AbortController>();

  const run = async (id: number, name: string, input: unknown) => {
    const task = byName.get(name);
    if (!task) {
      post(
        {
          type: 'failed',
          id,
          name: 'BackgroundTaskError',
          message: `Unknown background task "${name}"`,
        },
        [],
      );
      return;
    }
    const controller = new AbortController();
    running.set(id, controller);
    try {
      const result = await task.run(input as never, {
        signal: controller.signal,
        emit: (part, transfer = []) => {
          if (!controller.signal.aborted)
            post({ type: 'part', id, part }, [...transfer]);
        },
      });
      if (controller.signal.aborted) return;
      post({ type: 'done', id, output: result.output }, [
        ...(result.transfer ?? []),
      ]);
    } catch (error) {
      if (controller.signal.aborted) return;
      post(
        {
          type: 'failed',
          id,
          name: error instanceof Error ? error.name : 'Error',
          message: error instanceof Error ? error.message : String(error),
        },
        [],
      );
    } finally {
      running.delete(id);
    }
  };

  return {
    receive(request: BackgroundRequest): Promise<void> {
      if (request.type === 'cancel') {
        running.get(request.id)?.abort();
        return Promise.resolve();
      }
      return run(request.id, request.task, request.input);
    },
  };
}

import type { CompletionVerdict } from '../types';
import type { EditRequest } from '../window/buildEditRequest';
import type { InsertRequest } from '../window/buildInsertRequest';
import {
  composeEditText,
  composeInsertText,
} from '../window/composeCandidateText';
import { propagateEdit } from './propagateEdit';
import { validateCompletion } from './validateCompletion';

type Request = InsertRequest | EditRequest;

interface ProviderCompletion {
  readonly text: string;
  readonly finishReason: 'stop' | 'length' | 'error';
}

function candidate(
  request: Request,
  text: string,
  authored: ReadonlySet<string>,
): CompletionVerdict {
  return request.shape === 'insert'
    ? validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(request, text),
        authored,
        parentId: request.parentId,
        afterId: request.afterId,
        beforeId: request.beforeId,
      })
    : validateCompletion({
        shape: 'edit',
        window: request.window,
        candidateText: composeEditText(request, text),
        authored,
      });
}

/**
 * A token-limited insert often contains several complete cards before its unfinished tail. Some
 * providers report such an unfinished response as `stop`, so syntax diagnostics also qualify.
 * A repeated row may contain valid cards before the model walks out of a clipped frame.
 * Keep the longest whole-line prefix that passes the *same* complete candidate validation.
 * Edits are never shortened: a partial rewritten region can silently erase its original tail.
 */
export function admitCompletion(
  request: Request,
  completion: ProviderCompletion,
  authored: ReadonlySet<string>,
): CompletionVerdict {
  if (completion.finishReason === 'error')
    return { kind: 'rejected', reason: 'provider-error' };
  if (request.shape === 'edit' && completion.finishReason === 'length')
    return { kind: 'rejected', reason: 'budget' };

  const full = candidate(request, completion.text, authored);
  if (full.kind === 'patch')
    return request.shape === 'edit'
      ? propagateEdit(request, full, authored)
      : full;
  const clipped =
    full.reason === 'out-of-window' &&
    full.detail?.endsWith(':clipped-by-parent');
  const unfinished = full.reason === 'unparseable';
  if (
    request.shape !== 'insert' ||
    (completion.finishReason !== 'length' && !clipped && !unfinished)
  )
    return full;

  for (
    let end = completion.text.lastIndexOf('\n');
    end >= 0;
    end = completion.text.lastIndexOf('\n', end - 1)
  ) {
    const prefix = completion.text.slice(0, end + 1);
    if (prefix.length === completion.text.length || !/>\s*$/.test(prefix))
      continue;
    const verdict = candidate(request, prefix, authored);
    if (verdict.kind === 'patch') return verdict;
  }
  return completion.finishReason === 'length'
    ? { kind: 'rejected', reason: 'budget' }
    : full;
}

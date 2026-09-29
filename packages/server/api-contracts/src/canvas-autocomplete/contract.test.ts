import { describe, expect, it } from 'vitest';
import {
  CanvasAutocompleteCompleteRequestSchema,
  CanvasAutocompleteCompleteResponseSchema,
  CanvasAutocompleteReportRequestSchema,
  MAX_COMPLETE_REQUEST_BYTES,
  canvasAutocompleteContract,
} from './contract';

const completeRequest = {
  workspaceId: 'workspace-1',
  requestId: 'request-1',
  shape: 'insert' as const,
  prompt:
    '<Crystal version="1">\n  <Page id="p1" name="Home">\n    <Rect id="a" x={0} y={0} w={10} h={10} />\n',
  suffix: '  </Page>\n</Crystal>\n',
  k: 3,
};

describe('canvas autocomplete completion contract', () => {
  it('publishes complete and report and no legacy select procedure', () => {
    expect(canvasAutocompleteContract).toHaveProperty('complete');
    expect(canvasAutocompleteContract).toHaveProperty('report');
    expect(canvasAutocompleteContract).not.toHaveProperty('select');
    expect(Object.keys(canvasAutocompleteContract).sort()).toEqual([
      'complete',
      'report',
    ]);
  });

  it('accepts a bounded insert request and rejects a region on it', () => {
    expect(
      CanvasAutocompleteCompleteRequestSchema.parse(completeRequest),
    ).toEqual(completeRequest);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...completeRequest,
        region: 'x',
      }).success,
    ).toBe(false);
  });

  it('requires a region for an edit request and caps k at 3 and editHistory at 8', () => {
    const edit = {
      ...completeRequest,
      shape: 'edit' as const,
      suffix: undefined,
      region: '<Rect id="a" x={0} y={0} w={10} h={10} /><|cursor|>',
      editHistory: ['--- a\n+++ b'],
      k: 1,
    };
    expect(CanvasAutocompleteCompleteRequestSchema.parse(edit)).toEqual(edit);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...edit,
        region: undefined,
      }).success,
    ).toBe(false);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...completeRequest,
        k: 4,
      }).success,
    ).toBe(false);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...edit,
        editHistory: Array.from({ length: 9 }, () => 'd'),
      }).success,
    ).toBe(false);
  });

  it('rejects a request whose text exceeds the byte ceiling', () => {
    const big = {
      ...completeRequest,
      prompt: 'x'.repeat(MAX_COMPLETE_REQUEST_BYTES + 1),
    };
    expect(CanvasAutocompleteCompleteRequestSchema.safeParse(big).success).toBe(
      false,
    );
  });

  it('bounds the response to k completions with a closed finish reason', () => {
    const response = {
      completions: [
        {
          text: '<Rect id="b" x={20} y={0} w={10} h={10} />\n',
          finishReason: 'stop',
          latencyMs: 210,
        },
      ],
      timings: { totalMs: 230, providerMs: 210 },
    };
    expect(CanvasAutocompleteCompleteResponseSchema.parse(response)).toEqual(
      response,
    );
    expect(
      CanvasAutocompleteCompleteResponseSchema.safeParse({
        ...response,
        completions: [{ ...response.completions[0], finishReason: 'other' }],
      }).success,
    ).toBe(false);
  });

  it('accepts a decision report and rejects an unknown decision', () => {
    expect(
      CanvasAutocompleteReportRequestSchema.parse({
        workspaceId: 'w',
        requestId: 'r',
        decision: 'accepted',
      }),
    ).toEqual({ workspaceId: 'w', requestId: 'r', decision: 'accepted' });
    expect(
      CanvasAutocompleteReportRequestSchema.safeParse({
        workspaceId: 'w',
        requestId: 'r',
        decision: 'liked',
      }).success,
    ).toBe(false);
  });
});

describe('canvas autocomplete completion contract bounds', () => {
  it('rejects edit history on an insert request', () => {
    const result = CanvasAutocompleteCompleteRequestSchema.safeParse({
      ...completeRequest,
      editHistory: ['--- a\n+++ b'],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['editHistory'],
    ]);
  });

  it('bounds the total text even when every field is under the ceiling', () => {
    const prompt = 'x'.repeat(40 * 1024);
    const suffix = 'y'.repeat(30 * 1024);
    const result = CanvasAutocompleteCompleteRequestSchema.safeParse({
      ...completeRequest,
      prompt,
      suffix,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[]]);
  });

  it('measures the ceiling in UTF-8 bytes, not characters', () => {
    const atCeiling = 'ł'.repeat(MAX_COMPLETE_REQUEST_BYTES / 2);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...completeRequest,
        prompt: atCeiling,
        suffix: undefined,
      }).success,
    ).toBe(true);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...completeRequest,
        prompt: `${atCeiling}ł`,
        suffix: undefined,
      }).success,
    ).toBe(false);
  });

  it('accepts a closed rejection reason only on a rejected decision', () => {
    const rejected = {
      workspaceId: 'w',
      requestId: 'r',
      decision: 'rejected' as const,
      rejection: 'forbidden-op' as const,
    };
    expect(CanvasAutocompleteReportRequestSchema.parse(rejected)).toEqual(
      rejected,
    );
    expect(
      CanvasAutocompleteReportRequestSchema.safeParse({
        ...rejected,
        rejection: 'the model drew a cat',
      }).success,
    ).toBe(false);
    const misplaced = CanvasAutocompleteReportRequestSchema.safeParse({
      ...rejected,
      decision: 'accepted',
    });
    expect(misplaced.success).toBe(false);
    expect(misplaced.error?.issues.map((issue) => issue.path)).toEqual([
      ['rejection'],
    ]);
    const diagnosed = {
      ...rejected,
      rejection: 'invalid-attrs' as const,
      rejectionDetail: 'duplicate-id' as const,
    };
    expect(CanvasAutocompleteReportRequestSchema.parse(diagnosed)).toEqual(
      diagnosed,
    );
    expect(
      CanvasAutocompleteReportRequestSchema.safeParse({
        ...diagnosed,
        rejectionDetail: 'a private node id',
      }).success,
    ).toBe(false);
    expect(
      CanvasAutocompleteReportRequestSchema.safeParse({
        ...diagnosed,
        rejection: 'collision',
      }).success,
    ).toBe(false);
  });
});

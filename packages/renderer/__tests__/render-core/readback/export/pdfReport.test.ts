/**
 * The vector-PDF degradation report, decoded into the product's `ExportReport`.
 *
 * This decoder is the last step of the never-silent contract: render-core notes
 * every lossy conversion as it emits, and unless the record survives the trip
 * across the host boundary the user finds out by looking at the file.
 */
import { describe, expect, it } from 'vitest';
import { decodePdfExportReport } from '../../../../src/render-core/readback/export/pdfReport';

describe('decodePdfExportReport', () => {
  it('maps each status onto the outcome kind that means the same thing', () => {
    const report = decodePdfExportReport(
      JSON.stringify([
        { code: 'effect-rasterized', status: 'rasterized', node: 7 },
        {
          code: 'stroke-alignment-approximated',
          status: 'approximated',
          node: 8,
        },
        { code: 'backdrop-unsupported', status: 'omitted', node: 9 },
        { code: 'effect-rasterization-failed', status: 'omitted', node: 10 },
        { code: 'instance-rasterized', status: 'rasterized', node: 11 },
        { code: 'image-budget-rejected', status: 'omitted', node: 12 },
      ]),
    );

    expect(report.outcomes).toEqual([
      {
        kind: 'rasterized',
        nodeId: '7',
        reason: { code: 'effect-rasterized' },
      },
      {
        kind: 'approximated',
        nodeId: '8',
        reason: { code: 'stroke-alignment-approximated' },
      },
      {
        kind: 'omitted',
        nodeId: '9',
        reason: { code: 'backdrop-unsupported' },
      },
      {
        kind: 'omitted',
        nodeId: '10',
        reason: { code: 'effect-rasterization-failed' },
      },
      {
        kind: 'rasterized',
        nodeId: '11',
        reason: { code: 'instance-rasterized' },
      },
      {
        kind: 'omitted',
        nodeId: '12',
        reason: { code: 'image-budget-rejected' },
      },
    ]);
  });

  it('preserves emit order', () => {
    // The report is read as a sequence — "what did this export cost, in the
    // order it happened" — so reordering it would misdescribe the export.
    const report = decodePdfExportReport(
      JSON.stringify([
        { code: 'backdrop-unsupported', status: 'omitted', node: 3 },
        { code: 'effect-rasterized', status: 'rasterized', node: 1 },
      ]),
    );

    expect(report.outcomes.map((outcome) => outcome.nodeId)).toEqual([
      '3',
      '1',
    ]);
  });

  it('surfaces a code this build does not know instead of dropping it', () => {
    // A renderer ahead of the app still lost something. Reporting it as an
    // unsupported node with the raw code keeps the loss visible; silently
    // skipping the entry would make a newer renderer report LESS.
    const report = decodePdfExportReport(
      JSON.stringify([
        { code: 'some-future-loss', status: 'omitted', node: 4 },
      ]),
    );

    expect(report.outcomes).toEqual([
      {
        kind: 'omitted',
        nodeId: '4',
        reason: { code: 'unsupported-node', detail: 'some-future-loss' },
      },
    ]);
  });

  it('reads an unknown status as omitted rather than assuming it survived', () => {
    const report = decodePdfExportReport(
      JSON.stringify([
        { code: 'effect-rasterized', status: 'who-knows', node: 5 },
      ]),
    );

    expect(report.outcomes[0]?.kind).toBe('omitted');
  });

  it('returns an empty report for anything it cannot read', () => {
    // A decoder that threw would let a reporting change break the export it
    // reports on.
    for (const input of [
      '',
      'not json',
      '{"not":"an array"}',
      '[42]',
      '[{"code":"x"}]',
    ]) {
      expect(decodePdfExportReport(input).outcomes).toEqual([]);
    }
  });
});

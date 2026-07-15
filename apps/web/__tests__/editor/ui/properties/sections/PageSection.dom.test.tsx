import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { PageSection } from '@/features/editor/ui/properties/sections/PageSection';

afterEach(() => {
  cleanup();
});

describe('PageSection (empty-state canvas properties section)', () => {
  it('renders collapsed by default — header present, body hidden', async () => {
    await renderWithDoc(<PageSection />);
    // The section header label is always rendered.
    expect(screen.getByText('Canvas properties')).toBeTruthy();
    expect(screen.queryByText('Canvas', { exact: true })).toBeNull();
    // The body (pattern segmented control) is NOT rendered while collapsed.
    expect(screen.queryByTitle('Dotted')).toBeNull();
  });
});

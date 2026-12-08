// Test helper (D5): a retracted item is shown struck through with its
// reason (plan.md §5.2), offers no edit/retract controls, and the "Show
// retracted" toggle hides it.

import { expect } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

export async function expectRetractedShownThenHidden(text: string, reason: string): Promise<void> {
  const el = await screen.findByText(text, { exact: false });
  expect(el.closest('.line-through')).not.toBeNull();
  const notes = screen.getAllByTestId('retracted-note');
  expect(notes.some((n) => within(n).queryByText(`Anledning: ${reason}`))).toBe(true);
  const toggle = screen.getAllByTestId('show-retracted')[0];
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  await waitFor(() => expect(screen.queryByText(text, { exact: false })).toBeNull());
  // Back on for the next test (the setting is kept in localStorage).
  fireEvent.click(screen.getAllByTestId('show-retracted')[0]);
}

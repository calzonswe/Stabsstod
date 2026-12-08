// RetractDialog — D5 fix round 1: stays open with a translated error when
// the retract fails; the reason is limited to 2000 characters.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.ts';
import { RetractDialog } from './Retracted.js';

describe('RetractDialog', () => {
  afterEach(cleanup);

  it('stays open with a translated error when the retract fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onClose = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <RetractDialog onConfirm={async () => { throw new Error('invalid payload for task'); }} onClose={onClose} />
      </I18nextProvider>,
    );
    const input = screen.getByLabelText('Anledning (obligatorisk)');
    expect(input).toHaveAttribute('maxLength', '2000');
    fireEvent.change(input, { target: { value: 'Dubblett' } });
    fireEvent.click(screen.getByRole('button', { name: 'Återkalla' }));
    expect(await screen.findByText('Det gick inte att återkalla. Försök igen.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Anledning (obligatorisk)')).toHaveValue('Dubblett');
  });

  it('closes after a successful retract', async () => {
    const onClose = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <RetractDialog onConfirm={async () => {}} onClose={onClose} />
      </I18nextProvider>,
    );
    fireEvent.change(screen.getByLabelText('Anledning (obligatorisk)'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Återkalla' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

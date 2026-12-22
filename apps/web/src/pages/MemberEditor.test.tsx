// B5: the member editor — user, role and staff functions.
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import MemberEditor from './MemberEditor.tsx';

const users = [
  { id: 'u1', username: 'alice', displayName: 'Alice A' },
  { id: 'u2', username: 'bob', displayName: null },
];
const functions = [
  { id: 'fA', name: 'Genomförande' },
  { id: 'fB', name: 'Samverkan' },
  { id: 'fC', name: 'Underrättelse' },
];

function renderEditor(props: Partial<React.ComponentProps<typeof MemberEditor>> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onCancel = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <MemberEditor users={users} functions={functions} onSave={onSave} onCancel={onCancel} {...props} />
    </I18nextProvider>,
  );
  return { onSave, onCancel };
}

describe('MemberEditor', () => {
  afterEach(() => cleanup());

  it('saves user, role and ticked functions', async () => {
    const { onSave } = renderEditor();
    fireEvent.change(screen.getByLabelText('Användare'), { target: { value: 'u2' } });
    fireEvent.change(screen.getByLabelText('Roll'), { target: { value: 'staff_member' } });
    fireEvent.click(screen.getByLabelText('Genomförande'));
    fireEvent.click(screen.getByLabelText('Samverkan'));
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        userId: 'u2',
        role: 'staff_member',
        functionIds: ['fA', 'fB'],
      }),
    );
  });

  it('disables the function checkboxes for an observer and saves no functions', async () => {
    const { onSave } = renderEditor({
      initial: { userId: 'u1', role: 'staff_member', functionIds: ['fA'] },
    });
    fireEvent.change(screen.getByLabelText('Roll'), { target: { value: 'observer' } });
    expect(screen.getByLabelText('Genomförande')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({ userId: 'u1', role: 'observer', functionIds: [] }),
    );
  });

  it('locks the user when editing and shows the error if saving fails', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('boom'));
    renderEditor({ onSave, initial: { userId: 'u1', role: 'staff_member', functionIds: ['fA'] } });
    expect(screen.getByLabelText('Användare')).toBeDisabled();
    expect((screen.getByLabelText('Genomförande') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
  });

  it('picks nobody in advance', () => {
    renderEditor();
    expect(screen.getByLabelText('Användare')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Spara' })).toBeDisabled();
  });

  it('calls onCancel', () => {
    const { onCancel } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }));
    expect(onCancel).toHaveBeenCalled();
  });
});

// Light/dark theme: follows the device until the user picks one, remembers the
// pick, and the wall display keeps its own fixed colours.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from './i18n.ts';
import { initTheme, useOwnColors } from './theme.js';
import { ThemeSwitch } from './components/ThemeSwitch.js';

function deviceIsDark(dark: boolean) {
  vi.stubGlobal('matchMedia', () => ({
    matches: dark,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}
const shown = () => document.documentElement.dataset.theme;
const renderSwitch = () =>
  render(
    <I18nextProvider i18n={i18n}>
      <ThemeSwitch />
    </I18nextProvider>,
  );

describe('theme', () => {
  beforeEach(() => {
    localStorage.clear();
    deviceIsDark(false);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('follows the device when the user has not chosen', () => {
    initTheme();
    expect(shown()).toBe('light');
    deviceIsDark(true);
    initTheme();
    expect(shown()).toBe('dark');
  });

  it('the switch turns dark mode on and off, and the choice survives a reload', () => {
    initTheme();
    renderSwitch();
    const sw = screen.getByRole('switch', { name: 'Mörkt läge' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(shown()).toBe('dark');
    initTheme(); // reload
    expect(shown()).toBe('dark');
    fireEvent.click(sw);
    expect(shown()).toBe('light');
  });

  it('a light choice wins over a dark device', () => {
    deviceIsDark(true);
    initTheme();
    renderSwitch();
    fireEvent.click(screen.getByRole('switch'));
    initTheme();
    expect(shown()).toBe('light');
  });

  it('a screen with its own colours is not recoloured while it is open', () => {
    deviceIsDark(true);
    initTheme();
    function Wall() {
      useOwnColors();
      return null;
    }
    const { unmount } = render(<Wall />);
    expect(shown()).toBe('light');
    unmount();
    expect(shown()).toBe('dark');
  });
});

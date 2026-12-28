// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { render, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MobileMenu } from '../src/islands/MobileMenu';

describe('mobile menu keyboard close', () => {
  it('closes on Escape and returns focus to the button that opened it', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Menu';
    document.body.appendChild(trigger);
    trigger.focus();

    render(<MobileMenu categories={[]} />);

    await act(async () => { window.dispatchEvent(new CustomEvent('zb-menu-open')); });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();

    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('falls back to the header menu button when a tap left nothing focused (touch browsers)', async () => {
    const menuButton = document.createElement('button');
    menuButton.id = 'header-menu-btn';
    document.body.appendChild(menuButton);
    (document.body as HTMLElement).focus();

    render(<MobileMenu categories={[]} />);

    await act(async () => { window.dispatchEvent(new CustomEvent('zb-menu-open')); });
    await act(async () => { window.dispatchEvent(new CustomEvent('zb-menu-close')); });

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(menuButton);
  });
});

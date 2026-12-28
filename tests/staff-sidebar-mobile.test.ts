// @vitest-environment happy-dom
import { expect, it } from 'vitest';

it('mobile staff navigation contains keyboard focus, closes on Escape and restores the trigger', async () => {
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true, writable: true });
  document.body.innerHTML = `
    <button id="sidebar-toggle" aria-expanded="false">Menu</button>
    <div id="sidebar-backdrop"></div>
    <nav id="sidebar"><button id="sidebar-close">Close navigation</button><a href="/staff">Dashboard</a><a href="/staff/orders"><span>Orders</span></a></nav>
    <main><button id="outside">Outside</button></main>`;
  await import('../src/scripts/staff-shell');
  const toggle = document.querySelector<HTMLButtonElement>('#sidebar-toggle')!;
  const links = document.querySelectorAll<HTMLAnchorElement>('#sidebar a');
  const sidebar = document.querySelector<HTMLElement>('#sidebar')!;
  const close = document.querySelector<HTMLButtonElement>('#sidebar-close')!;
  expect(sidebar.hasAttribute('inert')).toBe(true);
  document.body.style.overflow = 'auto';
  toggle.focus();
  toggle.click();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(close);
  expect(document.body.style.overflow).toBe('hidden');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  expect(document.activeElement).toBe(links[1]);
  links[1].focus();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  expect(document.activeElement).toBe(close);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(sidebar.classList.contains('open')).toBe(false);
  expect(document.activeElement).toBe(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(document.body.style.overflow).toBe('auto');

  toggle.click();
  links[1].querySelector('span')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(sidebar.classList.contains('open')).toBe(false);

  toggle.click();
  window.innerWidth = 768;
  window.dispatchEvent(new Event('resize'));
  expect(sidebar.classList.contains('open')).toBe(false);
  expect(sidebar.hasAttribute('inert')).toBe(false);
  expect(document.activeElement).toBe(links[0]);
  window.innerWidth = 390;
  window.dispatchEvent(new Event('resize'));
  expect(document.activeElement).toBe(toggle);
  expect(sidebar.hasAttribute('inert')).toBe(true);
  document.body.style.overflow = '';
  document.body.innerHTML = '';
});

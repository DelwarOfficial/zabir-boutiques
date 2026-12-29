// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { OrderTrack } from '../src/islands/OrderTrack';
import { formatOrderDate, orderStatusLabel } from '../src/lib/order-status-text';

const ORDER = {
  order_number: 'ZB-20261229-FEDE3D',
  status: 'pending_review',
  payment_status: 'created',
  total_paisa: 256900,
  created_at: '2026-12-29 06:13:41',
  updated_at: '2026-12-29 06:13:43',
};

function answer(status: number, body: unknown) {
  const calls: Array<{ url: string; method?: string; body: string }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: any, init?: any) => {
    calls.push({ url: String(input), method: init?.method, body: String(init?.body ?? '') });
    return { ok: status < 400, status, json: async () => body } as Response;
  }));
  return calls;
}

function lookUp() {
  fireEvent.change(screen.getByLabelText(/^Phone number/), { target: { value: '01712345601' } });
  fireEvent.change(screen.getByLabelText(/^Order number/), { target: { value: 'zb-20261229-fede3d' } });
  fireEvent.click(screen.getByRole('button', { name: /Find my order/ }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

describe('an order status in words a customer reads', () => {
  it('names every status the shop uses', () => {
    expect(orderStatusLabel('pending_review')).toBe('Received. We will confirm it by phone or WhatsApp.');
    expect(orderStatusLabel('staff_confirmed')).toBe('Confirmed');
    expect(orderStatusLabel('packing')).toBe('Being packed');
    expect(orderStatusLabel('shipped')).toBe('On its way');
    expect(orderStatusLabel('delivered')).toBe('Delivered');
    expect(orderStatusLabel('cancelled')).toBe('Cancelled');
    expect(orderStatusLabel('refunded')).toBe('Refunded');
    expect(orderStatusLabel('something-new')).toBe('In progress');
  });

  it('gives the date in Dhaka time, where the customer is', () => {
    expect(formatOrderDate('2026-12-29 06:13:41')).toBe('29 December 2026');
    expect(formatOrderDate('2026-12-29 20:30:00')).toBe('30 December 2026');
  });
});

describe('looking up an order', () => {
  it('sends the two fields to the track endpoint and shows the order as a page, not as JSON', async () => {
    const calls = answer(200, { order: ORDER });
    render(<OrderTrack helpId="order-number-help" />);
    lookUp();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Order ZB-20261229-FEDE3D'));
    expect(calls[0]).toMatchObject({ url: '/api/orders/track', method: 'POST' });
    expect(JSON.parse(calls[0].body)).toEqual({ phone: '01712345601', order_number: 'ZB-20261229-FEDE3D' });
    const shown = screen.getByRole('status');
    expect(shown).toHaveTextContent('Received. We will confirm it by phone or WhatsApp.');
    expect(shown).toHaveTextContent('৳2,569');
    expect(shown).toHaveTextContent('29 December 2026');
  });

  it('says so in plain words when nothing matches', async () => {
    answer(404, { error: 'Order not found' });
    render(<OrderTrack helpId="order-number-help" />);
    lookUp();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("We couldn't find an order with that number and phone number. Check both and try again.");
  });

  it("passes on the server's own wording for a wrong phone number", async () => {
    answer(400, { error: 'Invalid Bangladeshi mobile number. Enter 11 digits starting with 01X.' });
    render(<OrderTrack helpId="order-number-help" />);
    lookUp();
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid Bangladeshi mobile number. Enter 11 digits starting with 01X.');
  });

  it('asks for a minute when the shop has to slow the lookups down', async () => {
    answer(429, { error: 'Too many requests' });
    render(<OrderTrack helpId="order-number-help" />);
    lookUp();
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries in a minute. Wait a moment and try again.');
  });

  it('keeps the typed numbers when the connection fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    render(<OrderTrack helpId="order-number-help" />);
    lookUp();
    expect(await screen.findByRole('alert')).toHaveTextContent('Network problem. Check your connection and try again.');
    expect(screen.getByLabelText(/^Order number/)).toHaveValue('ZB-20261229-FEDE3D');
  });

  it("starts with the order number the Track order link brings", () => {
    window.history.replaceState({}, '', '/order-track?order_number=zb-20261229-fede3d');
    render(<OrderTrack helpId="tracking-number-help" />);
    expect(screen.getByLabelText(/^Order number/)).toHaveValue('ZB-20261229-FEDE3D');
    expect(screen.getByLabelText(/^Order number/)).toHaveAttribute('aria-describedby', 'tracking-number-help');
  });

  it('is what both lookup pages show, in place of a form that posted to the JSON endpoint', () => {
    for (const file of ['src/pages/orders.astro', 'src/pages/order-track.astro']) {
      const page = readFileSync(file, 'utf8');
      expect(page, file).toContain('<OrderTrack');
      expect(page, file).not.toContain('action="/api/orders/track"');
    }
  });
});

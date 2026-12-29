// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { GuestCheckout } from '../src/islands/GuestCheckout';

const mockAddItem = vi.fn();
const mockUpdateQuantity = vi.fn();
const mockClear = vi.fn();
let mockCartItems: any[] = [];

const mockUseLocalCart = vi.fn(() => ({
  items: mockCartItems,
  itemCount: mockCartItems.reduce((s: number, i: any) => s + i.quantity, 0),
  subtotalPaisa: mockCartItems.reduce((s: number, i: any) => s + i.unitPricePaisa * i.quantity, 0),
  addItem: mockAddItem,
  updateQuantity: mockUpdateQuantity,
  clear: mockClear,
}));

const mockReadCartSessionId = vi.fn(() => 'test-session-id');
const mockApplyOutOfStockUpdate = vi.fn();
const mockReadCart = vi.fn(() => mockCartItems);
const mockWriteVersion = vi.fn();
const mockFetchCartFromServer = vi.fn();

vi.mock('../src/hooks/useLocalCart', () => ({
  useLocalCart: () => mockUseLocalCart(),
}));

vi.mock('../src/lib/cart-store', () => ({
  readCartSessionId: (...args: any[]) => mockReadCartSessionId(...args),
  applyOutOfStockUpdate: (...args: any[]) => mockApplyOutOfStockUpdate(...args),
  readCart: (...args: any[]) => mockReadCart(...args),
  writeVersion: (...args: any[]) => mockWriteVersion(...args),
  fetchCartFromServer: (...args: any[]) => mockFetchCartFromServer(...args),
  CART_STORAGE_KEY: 'zb_cart_v68a',
}));

const CART_ITEM = {
  variantId: 'v1', productId: 'p1', title: 'Item 1',
  imageUrl: '/img.jpg', variantLabel: 'Red', unitPricePaisa: 50000, quantity: 2, availableQuantity: 10,
};

// Route fetches: /api/cart (reconciliation on mount) always returns an empty
// server cart; the checkout POST is whatever the current test staged.
let checkoutResponse: any;

function fillContact() {
  fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '01712345678' } });
  fireEvent.change(screen.getByPlaceholderText('Enter your name'), { target: { value: 'Ayesha Rahman' } });
  // N-28: email is required â€” a COD order can be escalated to partial_prepay
  // and the payment provider rejects a charge without an email.
  fireEvent.change(screen.getByPlaceholderText('ayesha@example.com'), { target: { value: 'ayesha@example.com' } });
}

function fillDelivery() {
  fireEvent.change(screen.getByPlaceholderText('House, road, area, district'), { target: { value: '123 Main Street, Dhaka 1205' } });
}

function fillFormAndPlaceOrder() {
  fillContact();
  fillDelivery();
  fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
}

beforeEach(() => {
  mockCartItems = [];
  mockUseLocalCart.mockClear();
  mockReadCartSessionId.mockClear();
  mockApplyOutOfStockUpdate.mockClear();
  mockAddItem.mockClear();
  mockClear.mockClear();
  checkoutResponse = { ok: true, status: 200, json: async () => ({ ok: true, order_number: 'ORD-001' }) };
  vi.stubGlobal('fetch', vi.fn(async (input: any, init?: any) => {
    if (typeof input === 'string' && input === '/api/cart') {
      return { ok: true, status: 200, json: async () => ({ ok: true, items: [], currentVersion: 0 }) } as Response;
    }
    if (typeof input === 'string' && input === '/api/checkout/validate-coupon') {
      return { ok: true, status: 200, json: async () => ({ ok: false }) } as Response;
    }
    return checkoutResponse as Response;
  }));
  vi.stubGlobal('crypto', { randomUUID: () => 'uuid-xxx' });
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GuestCheckout', () => {
  it('uses the server address rule before ordering, even after choosing inside Dhaka', () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    fireEvent.click(screen.getByRole('button', { name: /Inside Dhaka/ }));
    fireEvent.change(screen.getByPlaceholderText('House, road, area, district'), { target: { value: 'House 12, Gazipur, Dhaka' } });
    expect(screen.getByRole('button', { name: /Outside Dhaka/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Delivery area is based on your address/)).toBeInTheDocument();
    expect(screen.getAllByText('৳1,120').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByPlaceholderText('House, road, area, district'), { target: { value: 'House 12, Dhanmondi, Dhaka' } });
    expect(screen.getByRole('button', { name: /Inside Dhaka/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText('৳1,070').length).toBeGreaterThan(0);
  });

  it('shows the authoritative total returned with the created order', async () => {
    mockCartItems = [CART_ITEM];
    checkoutResponse = { ok: true, status: 201, json: async () => ({ ok: true, order_number: 'ORD-001', total_paisa: 112000 }) };
    render(<GuestCheckout />);
    fillFormAndPlaceOrder();
    expect(await screen.findByText('Order total')).toBeInTheDocument();
    expect(screen.getByText('৳1,120')).toBeInTheDocument();
  });

  it('focuses each server refusal so a sticky-button user sees the error', async () => {
    mockCartItems = [CART_ITEM];
    checkoutResponse = { ok: false, status: 402, json: async () => ({ ok: false, code: 'COD_VALUE_EXCEEDED', message: 'Advance payment required.' }) };
    render(<GuestCheckout />);
    fillFormAndPlaceOrder();
    const alert = await screen.findByRole('alert');
    await waitFor(() => expect(alert).toHaveFocus());
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
  });

  it('renders the guest checkout form', () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    expect(screen.getByRole('heading', { name: 'Place your order' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Contact' })).toBeTruthy();
  });

  it('shows empty cart message when no items', () => {
    render(<GuestCheckout />);
    expect(screen.getByText(/cart is empty/)).toBeTruthy();
  });

  it('renders cart items', () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    expect(screen.getByText('Item 1')).toBeTruthy();
    expect(screen.getByText('Red')).toBeTruthy();
  });

  it('renders every section at once (single scroll â€” no wizard steps)', () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    for (const heading of ['Contact', 'Delivery', 'Payment', 'Review and place order']) {
      expect(screen.getByRole('heading', { name: heading })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: /Continue/ })).toBeNull();
  });

  it('shows error alert on checkout failure', async () => {
    mockCartItems = [CART_ITEM];
    checkoutResponse = { ok: false, status: 400, json: async () => ({ ok: false, code: 'CHECKOUT_FAILED', message: 'Checkout failed' }) };
    render(<GuestCheckout />);
    fillFormAndPlaceOrder();
    await waitFor(() => { expect(screen.getByText('Checkout failed')).toBeTruthy(); });
  });

  it('shows success state on successful checkout', async () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    fillFormAndPlaceOrder();
    await waitFor(() => {
      expect(screen.getByText('Order placed!')).toBeTruthy();
      expect(screen.getByText('ORD-001')).toBeTruthy();
    });
  });

  it('handles 402 PREPAYMENT_REQUIRED by retrying with partial_prepay', async () => {
    mockCartItems = [{ ...CART_ITEM, quantity: 4 }];
    checkoutResponse = { ok: true, status: 200, json: async () => ({ ok: true, order_number: 'ORD-002', checkout_url: '/uddoktapay' }) };
    const responses: Array<{ status: number; body: any }> = [
      { status: 402, body: { ok: false, code: 'PREPAYMENT_REQUIRED' } },
      { status: 200, body: { ok: true, order_number: 'ORD-002', checkout_url: '/uddoktapay' } },
    ];
    let call = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: any, init?: any) => {
      if (typeof input === 'string' && input === '/api/cart') {
        return { ok: true, status: 200, json: async () => ({ ok: true, items: [], currentVersion: 0 }) } as Response;
      }
      const r = responses[Math.min(call, responses.length - 1)];
      call++;
      return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body } as Response;
    }));
    render(<GuestCheckout />);
    fillFormAndPlaceOrder();
    await waitFor(() => {
      expect(screen.getByText('Order placed!')).toBeTruthy();
      expect(screen.getByText('ORD-002')).toBeTruthy();
    });
  });

  it('shows prepayment warning when totalQuantity > 2 and COD', () => {
    mockCartItems = [{ ...CART_ITEM, quantity: 3 }];
    render(<GuestCheckout />);
    expect(screen.getByText(/three or more items/)).toBeTruthy();
  });

  it('does not show prepayment warning for qty <= 2', () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    expect(screen.queryByText(/three or more items/)).toBeNull();
  });

  it('handles OUT_OF_STOCK response from server', async () => {
    mockCartItems = [CART_ITEM];
    checkoutResponse = { ok: false, status: 409, json: async () => ({ ok: false, code: 'OUT_OF_STOCK', message: 'Item out of stock', failed_cart_index: 0, available_quantity: 0 }) };
    render(<GuestCheckout />);
    fillFormAndPlaceOrder();
    await waitFor(() => {
      expect(mockApplyOutOfStockUpdate).toHaveBeenCalledWith('v1', 0);
    });
  });

  it('shows error alert when checkout fails (400/202 both hit same error path)', async () => {
    mockCartItems = [CART_ITEM];
    checkoutResponse = { ok: false, status: 400, json: async () => ({ ok: false, code: 'GENERIC_FAIL', message: 'Something went wrong' }) };
    render(<GuestCheckout />);
    fillFormAndPlaceOrder();
    await waitFor(() => {
      expect(screen.getByText('Something went wrong')).toBeTruthy();
    });
  });
});

describe('GuestCheckout: a shopper is told what is missing', () => {
  const checkoutCalls = () => (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(([url]) => url === '/api/checkout').length;

  it('offers Place order from the start, and on an empty form says what is wrong without sending anything', () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    const order = screen.getByRole('button', { name: /Place order/ });
    expect(order).not.toBeDisabled();

    fireEvent.click(order);

    // One place that says what is wrong, which takes focus so it is read out.
    const summary = screen.getByRole('alert');
    expect(summary).toHaveTextContent('There is a problem');
    expect(summary).toHaveFocus();
    expect([...summary.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Enter your full name', 'Enter your phone number', 'Enter your email address', 'Enter your full address',
    ]);
    expect(checkoutCalls()).toBe(0);
    // And each field says it about itself.
    const name = screen.getByPlaceholderText('Enter your name');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Enter your full name.');
    expect(screen.getByLabelText('Phone number')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByPlaceholderText('House, road, area, district')).toHaveAttribute('aria-invalid', 'true');
  });

  it('moves focus to the field a problem names', () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    fireEvent.click(screen.getByRole('link', { name: 'Enter your phone number' }));
    expect(screen.getByLabelText('Phone number')).toHaveFocus();
  });

  it('keeps a wrong number on the list with the reason, until it is right', () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '017' } });
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    const links = [...screen.getByRole('alert').querySelectorAll('a')].map((a) => a.textContent);
    expect(links).toHaveLength(4);
    expect(links[1]).not.toBe('Enter your phone number');

    fillContact();
    fillDelivery();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByPlaceholderText('Enter your name')).toHaveAttribute('aria-invalid', 'false');
  });

  it('then places the order exactly as before', async () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    fillContact();
    fillDelivery();
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => { expect(screen.getByText('Order placed!')).toBeTruthy(); });
    expect(checkoutCalls()).toBe(1);
  });
});

describe('GuestCheckout: the cash-on-delivery limit is known before the order is placed', () => {
  const LIMIT_NOTE = 'Cash on delivery is available for orders up to ৳5,000 in total, delivery included.';

  it('states the limit under the payment choices', () => {
    mockCartItems = [CART_ITEM];
    render(<GuestCheckout />);
    expect(screen.getByText(LIMIT_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(/above the cash-on-delivery limit/)).toBeNull();
  });

  it('says a total over the limit is paid online, counting the delivery charge', () => {
    mockCartItems = [{ ...CART_ITEM, unitPricePaisa: 499900, quantity: 1 }]; // ৳4,999 + ৳70 delivery = ৳5,069
    render(<GuestCheckout />);
    const notice = screen.getByText('This total is above the cash-on-delivery limit of ৳5,000. Pay online to confirm.');
    expect(notice.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByText(LIMIT_NOTE)).toBeInTheDocument();
  });

  it('says nothing about a limit it cannot read', () => {
    (window as unknown as { __zbSettings?: Record<string, string> }).__zbSettings = { 'commerce.max_cod_value_paisa': '0' };
    mockCartItems = [{ ...CART_ITEM, unitPricePaisa: 499900, quantity: 1 }];
    try {
      render(<GuestCheckout />);
      expect(screen.queryByText(/Cash on delivery is available/)).toBeNull();
      expect(screen.queryByText(/above the cash-on-delivery limit/)).toBeNull();
    } finally {
      delete (window as unknown as { __zbSettings?: Record<string, string> }).__zbSettings;
    }
  });
});

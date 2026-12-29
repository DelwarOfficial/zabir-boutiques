// The three status icons. Each is a constant, so building it as markup is safe. The message
// is not: it can carry a product name, so it goes in as text further down.
const TOAST_ICONS: Record<string, string> = {
  success:
    '<svg class="h-4 w-4 shrink-0 text-[var(--success)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="10"/></svg>',
  error:
    '<svg class="h-4 w-4 shrink-0 text-[var(--danger)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>',
  info:
    '<svg class="h-4 w-4 shrink-0 text-[var(--brand)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
};

// A floating card in the shop's own colours. The icon carries the status, and the words keep
// the ink colour, which is what passes 4.5:1 in both the light and the dark theme.
const TOAST_CLASS =
  'toast pop pointer-events-auto flex items-start gap-3 bg-[var(--surface)] p-4 text-[13px] font-semibold leading-normal text-[var(--ink)] shadow-lg';

const DISMISS_CLASS =
  'tap-44 -mr-1.5 -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-[var(--surface-soft)] focus-visible:ring-2 focus-visible:ring-[var(--brand)]';

window.showToast = function showToast(message: string, variant: 'success' | 'error' | 'info' = 'success', duration = 3000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = TOAST_CLASS;
  toast.innerHTML = TOAST_ICONS[variant] || TOAST_ICONS.info;

  const words = document.createElement('div');
  words.className = 'flex-1';
  words.textContent = message;

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = DISMISS_CLASS;
  dismiss.setAttribute('aria-label', 'Dismiss toast');
  dismiss.innerHTML =
    '<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 18L18 6M6 6l12 12"/></svg>';

  toast.appendChild(words);
  toast.appendChild(dismiss);

  const removeToast = () => {
    toast.classList.add('toast-leaving');
    window.setTimeout(() => toast.remove(), 300);
  };

  dismiss.addEventListener('click', removeToast);
  container.appendChild(toast);

  if (duration > 0) {
    window.setTimeout(removeToast, duration);
  }
};

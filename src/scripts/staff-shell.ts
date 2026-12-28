import { getCsrf } from '@/lib/csrf-client';

type StaffFormPayload = {
  message?: string;
  error?: string;
  redirect?: string;
  redirect_url?: string;
  [key: string]: unknown;
};

function syncCsrfToken(): void {
  const meta = document.querySelector('meta[name="zb-csrf"]');
  const csrfToken = meta instanceof HTMLMetaElement ? meta.content : '';
  window.__ZB_CSRF__ = csrfToken;

  try {
    if (csrfToken) {
      sessionStorage.setItem('zb-csrf', csrfToken);
    }
  } catch {
    // Ignore storage failures in private browsing or locked-down contexts.
  }
}

function applyStoredTheme(): void {
  try {
    const storedTheme = localStorage.getItem('zb-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const shouldUseDark = storedTheme === 'dark' || (!storedTheme && prefersDark);
    document.documentElement.setAttribute('data-theme', shouldUseDark ? 'dark' : 'light');
  } catch {
    document.documentElement.setAttribute('data-theme', 'light');
  }
}

function setupSidebar(): void {
  const sidebar = document.getElementById('sidebar');
  const toggle = document.getElementById('sidebar-toggle');
  const backdrop = document.getElementById('sidebar-backdrop');

  if (!(sidebar instanceof HTMLElement) || !(toggle instanceof HTMLButtonElement) || !(backdrop instanceof HTMLElement)) {
    return;
  }

  let previousOverflow = document.body.style.overflow;
  const links = () => Array.from(sidebar.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'));
  const setOpen = (open: boolean, restoreFocus = true) => {
    open = open && window.innerWidth < 768;
    const wasOpen = sidebar.classList.contains('open');
    sidebar.classList.toggle('open', open);
    backdrop.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    sidebar.toggleAttribute('inert', !open && window.innerWidth < 768);
    if (open && !wasOpen) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      links()[0]?.focus();
    } else if (!open && wasOpen) {
      document.body.style.overflow = previousOverflow;
      if (restoreFocus) toggle.focus();
    }
  };

  setOpen(false, false);
  toggle.addEventListener('click', () => setOpen(!sidebar.classList.contains('open')));
  document.getElementById('sidebar-close')?.addEventListener('click', () => setOpen(false));
  backdrop.addEventListener('click', () => setOpen(false));
  sidebar.addEventListener('click', (event) => {
    if (window.innerWidth < 768 && event.target instanceof Element && event.target.closest('a[href]')) {
      setOpen(false);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (!sidebar.classList.contains('open')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === 'Tab') {
      const items = links();
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !sidebar.contains(document.activeElement))) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !sidebar.contains(document.activeElement))) {
        event.preventDefault();
        first?.focus();
      }
    }
  });
  window.addEventListener('resize', () => {
    const active = document.activeElement;
    if (window.innerWidth >= 768) {
      setOpen(false, false);
      if (active === toggle || active === document.getElementById('sidebar-close')) {
        sidebar.querySelector<HTMLAnchorElement>('a[href]')?.focus();
      }
    } else if (!sidebar.classList.contains('open')) {
      if (sidebar.contains(active)) toggle.focus();
      setOpen(false, false);
    }
  });
}

function setupLogout(): void {
  const logoutButton = document.getElementById('logout-btn');
  if (!(logoutButton instanceof HTMLButtonElement)) return;

  logoutButton.addEventListener('click', async () => {
    try {
      await fetch('/api/staff/logout', {
        method: 'POST',
        headers: { 'X-CSRF-Token': getCsrf() },
      });
    } catch {
      // Best-effort logout; redirect regardless so the session cookie can be rechecked.
    }

    window.location.href = '/staff/login';
  });
}

function setupStaffForms(): void {
  document.addEventListener(
    'submit',
    async (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;

      const action = form.getAttribute('action') || '';
      const enctype = form.getAttribute('enctype') || '';
      if (form.method.toLowerCase() !== 'post' || !action.includes('/api/staff/')) return;
      if (enctype.includes('multipart') || form.dataset.noAutoCsrf !== undefined) return;

      const csrf = getCsrf();
      if (!csrf) return;

      event.preventDefault();

      const data = new FormData(form);
      const body = new URLSearchParams();
      data.forEach((value, key) => body.append(key, typeof value === 'string' ? value : value.name));

      const submitButton = form.querySelector('button[type="submit"], input[type="submit"]');
      if (submitButton instanceof HTMLButtonElement || submitButton instanceof HTMLInputElement) {
        submitButton.disabled = true;
      }

      try {
        const response = await fetch(action, {
          method: 'POST',
          headers: {
            'X-CSRF-Token': csrf,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body,
        });
        const isJson = (response.headers.get('content-type') || '').includes('application/json');
        const payload: StaffFormPayload = isJson
          ? await response.json().then((value) => value as StaffFormPayload).catch(() => ({} as StaffFormPayload))
          : {};

        if (response.ok) {
          if (typeof window.showToast === 'function') {
            window.showToast(payload.message || 'Saved successfully.', 'success');
          }

          document.dispatchEvent(
            new CustomEvent('staff:form-success', {
              detail: { action, formId: form.id || null, payload },
            }),
          );

          const redirectTarget =
            typeof payload.redirect_url === 'string'
              ? payload.redirect_url
              : typeof payload.redirect === 'string'
                ? payload.redirect
                : '';

          if (redirectTarget) {
            window.location.href = redirectTarget;
            return;
          }

          if (form.dataset.resetOnSuccess !== 'false') {
            form.reset();
          }

          if (form.dataset.reloadOnSuccess === 'true') {
            window.location.reload();
          }
        } else if (typeof window.showToast === 'function') {
          window.showToast(payload.error || payload.message || 'Action failed.', 'error');
        }
      } catch {
        if (typeof window.showToast === 'function') {
          window.showToast('Network error. Try again.', 'error');
        }
      } finally {
        if (submitButton instanceof HTMLButtonElement || submitButton instanceof HTMLInputElement) {
          submitButton.disabled = false;
        }
      }
    },
    true,
  );
}

syncCsrfToken();
applyStoredTheme();
setupSidebar();
setupLogout();
setupStaffForms();

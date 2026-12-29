import { useState, useEffect, useRef } from 'react';
import { PUBLIC_SETTINGS_DEFAULTS as store } from '../lib/public-settings';

type CategoryItem = {
  name: string;
  slug: string;
  subcategories: Array<{ name: string; slug: string }>;
};

type Props = {
  categories: CategoryItem[];
};

export function MobileMenu({ categories }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [dark, setDark] = useState(false);

  // The theme control lives here on phones (the compact header has no room);
  // the header button keeps the same stored preference on larger screens.
  useEffect(() => {
    if (isOpen) setDark(document.documentElement.getAttribute('data-theme') === 'dark');
  }, [isOpen]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    if (next) document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    try { localStorage.setItem('zb-theme', next ? 'dark' : 'light'); } catch {}
  }
  const menuRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    // Touch browsers do not focus a button on tap, so remember a real target:
    // whatever was focused, or the header menu button itself.
    function rememberTrigger() {
      const active = document.activeElement;
      previousFocusRef.current =
        active instanceof HTMLElement && active !== document.body
          ? active
          : (document.getElementById('header-menu-btn') as HTMLElement | null);
    }
    function handleOpen() {
      rememberTrigger();
      setIsOpen(true);
    }
    function handleClose() {
      setIsOpen(false);
      previousFocusRef.current?.focus();
    }
    window.addEventListener('zb-menu-open', handleOpen);
    window.addEventListener('zb-menu-close', handleClose);
    return () => {
      window.removeEventListener('zb-menu-open', handleOpen);
      window.removeEventListener('zb-menu-close', handleClose);
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape' || !isOpen) return;
      setIsOpen(false);
      // Keyboard users get their focus back where the menu took it from.
      previousFocusRef.current?.focus();
    }
    window.addEventListener('keydown', handleKeyDown);    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !menuRef.current) return;
    const focusableElements = menuRef.current.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex="0"]'
    );
    const firstElement = focusableElements[0] as HTMLElement;
    const lastElement = focusableElements[focusableElements.length - 1] as HTMLElement;

    if (firstElement) firstElement.focus();

    function handleTab(e: KeyboardEvent) {
      if (e.key !== 'Tab') return;
      if (e.shiftKey) {
        if (document.activeElement === firstElement) {
          lastElement.focus();
          e.preventDefault();
        }
      } else {
        if (document.activeElement === lastElement) {
          firstElement.focus();
          e.preventDefault();
        }
      }
    }

    window.addEventListener('keydown', handleTab);
    return () => window.removeEventListener('keydown', handleTab);
  }, [isOpen]);

  function toggleExpand(slug: string) {
    setExpandedCat((prev) => (prev === slug ? null : slug));
  }

  if (!isOpen) return null;

  return (
    <div lang="en" className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-labelledby="menu-title">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 transition-opacity fade-in"
        onClick={() => setIsOpen(false)}
      />

      {/* Menu body */}
      <div
        ref={menuRef}
        className="relative flex h-full w-[280px] flex-col bg-[var(--surface)] shadow-xl" /* taste-skill-ignore: the drawer is a real overlay */
      >
        <div className="flex h-16 shrink-0 items-center justify-between px-5">
          <h2 id="menu-title" className="text-xl font-extrabold tracking-tight text-[var(--ink)]">Menu</h2>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="tap-44 -mr-2 cursor-pointer rounded-lg p-2 text-[var(--muted)] transition hover:bg-[var(--surface-soft)] hover:text-[var(--ink)]"
            aria-label="Close menu"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
          <nav aria-label="Collections" className="space-y-1">
            <a
              href="/"
              className="flex h-11 items-center rounded-xl px-3 text-base font-bold text-[var(--ink)] transition hover:bg-[var(--surface-soft)]"
            >
              Home
            </a>

            <div className="space-y-0.5">
              <p className="flex h-11 items-center px-3 text-base font-bold text-[var(--ink)]">Collections</p>
              <div className="space-y-0.5 pl-3">
                {categories.map((category) => {
                  const isExpanded = expandedCat === category.slug;
                  return (
                    <div key={category.slug} className="space-y-1">
                      <button
                        type="button"
                        onClick={() => toggleExpand(category.slug)}
                        aria-expanded={isExpanded}
                        className="tap-44 flex h-11 w-full cursor-pointer items-center justify-between rounded-xl px-3 text-base font-semibold text-[var(--ink)] transition hover:bg-[var(--surface-soft)]"
                      >
                        <span lang="en">{category.name}</span>
                        <svg
                          className={`h-4 w-4 transform text-[var(--muted)] transition-transform duration-200 ${isExpanded ? 'rotate-180 text-[var(--brand)]' : ''}`}
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth="2"
                          aria-hidden="true"
                        >
                          <path d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>

                      {isExpanded && (
                        <div className="pop ml-4 space-y-0.5 pl-4">
                          <a
                            href={`/categories/${category.slug}`}
                            className="flex h-11 items-center rounded-xl px-3 text-base font-semibold text-[var(--brand)] transition hover:bg-[var(--surface-soft)]"
                          >
                            All {category.name}
                          </a>
                          {category.subcategories.map((sub) => (
                            <a
                              key={sub.slug}
                              href={`/categories/${sub.slug}`}
                              className="flex h-11 items-center rounded-xl px-3 text-base font-semibold text-[var(--ink)] transition hover:bg-[var(--surface-soft)]"
                            >
                              {sub.name}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </nav>

          <div className="space-y-2">
            <h3 className="px-3 text-base font-bold text-[var(--ink)]">Address</h3>
            <p data-store-address className="px-3 text-base leading-relaxed text-[var(--ink)]">
              {store['store.address']}
            </p>
            <a
              data-store-whatsapp
              href={store['store.social_whatsapp']}
              className="tap-44 flex h-11 items-center gap-2 rounded-xl px-3 text-base font-semibold text-[var(--brand)] transition hover:bg-[var(--surface-soft)]"
            >
              <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884"/></svg>
              WhatsApp
            </a>
          </div>

          <div className="space-y-2">
            <h3 className="px-3 text-base font-bold text-[var(--ink)]">Appearance</h3>
            <button
              type="button"
              onClick={toggleTheme}
              aria-pressed={dark}
              className="tap-44 flex h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-base font-semibold text-[var(--ink)] transition hover:bg-[var(--surface-soft)]"
            >
              {dark ? (
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="5" /><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42 1.42M18.36 5.64l1.42 1.42" /></svg>
              ) : (
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" /></svg>
              )}
              {dark ? 'Light mode' : 'Dark mode'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

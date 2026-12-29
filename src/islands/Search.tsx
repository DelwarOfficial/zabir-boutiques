import { useState, useEffect, useRef } from 'react';
import { formatPaisa } from '../lib/money';

type SearchResult = {
  id: string;
  title: string;
  slug: string;
  imageUrl: string;
  pricePaisa: number;
  variantLabel: string;
};

type SearchResponse = {
  products?: SearchResult[];
};

export function Search() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [searched, setSearched] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchTimeout = useRef<number | null>(null);
  const requestRef = useRef(0);

  // Debounced search trigger; a slow earlier answer never overwrites a later one.
  useEffect(() => {
    if (searchTimeout.current) {
      window.clearTimeout(searchTimeout.current);
    }

    if (!query.trim() || query.length < 2) {
      setResults([]);
      setSearched(false);
      setIsOpen(false);
      return;
    }

    setLoading(true);
    const request = ++requestRef.current;
    searchTimeout.current = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query.trim())}`);
        const data = (await res.json().catch(() => ({}))) as SearchResponse;
        if (request !== requestRef.current) return;
        if (res.ok && Array.isArray(data.products)) {
          setResults(data.products.slice(0, 8));
          setSearched(true);
          setIsOpen(true);
        } else {
          setResults([]);
          setSearched(false);
          setIsOpen(false);
        }
      } catch {
        if (request !== requestRef.current) return;
        setResults([]);
        setSearched(false);
        setIsOpen(false);
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    }, 250);

    return () => {
      if (searchTimeout.current) window.clearTimeout(searchTimeout.current);
    };
  }, [query]);

  function clearSearch() {
    requestRef.current++;
    setQuery('');
    setResults([]);
    setSearched(false);
    setIsOpen(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  }

  // Click outside to close
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Keyboard navigation
  function handleKeyDown(e: React.KeyboardEvent) {
    if (!isOpen) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(prev => (prev === results.length - 1 ? 0 : prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(prev => (prev === 0 ? results.length - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    } else if (e.key === 'Enter') {
      if (activeIndex >= 0 && activeIndex < results.length) {
        e.preventDefault();
        window.location.href = `/products/${results[activeIndex].slug}`;
      }
    }
  }

  return (
    <div ref={containerRef} className="relative w-full max-w-md" onKeyDown={handleKeyDown}>
      <label className="flex relative w-full">
        <span className="sr-only">Search products</span>
        <div className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)] pointer-events-none">
          {loading ? (
            <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
            </svg>
          ) : (
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          )}
        </div>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          placeholder="Search products"
          aria-label="Search products"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls="search-listbox"
          aria-activedescendant={activeIndex >= 0 ? `search-option-${activeIndex}` : undefined}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => query.length >= 2 && (results.length > 0 || searched) && setIsOpen(true)}
          className="tap-44 h-12 w-full rounded-lg bg-[var(--surface-soft)] pl-11 pr-12 text-base text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--muted)] focus:bg-[var(--surface)]"
          autoComplete="off"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={clearSearch}
            className="tap-44 absolute right-0 top-1/2 grid h-12 w-11 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-[var(--muted)] hover:text-[var(--ink)]"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        ) : null}
      </label>

      {/* Autocomplete dropdown */}
      {isOpen && (results.length > 0 || searched) && (
        <div
          id="search-listbox"
          role="listbox"
          aria-label="Search results"
          className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-lg bg-[var(--surface)] py-1 shadow-lg pop" /* taste-skill-ignore: the results dropdown is a real overlay */
        >
          {results.map((product, idx) => (
            <a
              key={product.id}
              id={`search-option-${idx}`}
              href={`/products/${product.slug}`}
              role="option"
              aria-selected={activeIndex === idx}
              className={`flex items-center gap-3 px-4 py-3 text-base transition ${
                activeIndex === idx
                  ? 'bg-[var(--brand-storefront-light)] text-[var(--brand-storefront)] font-semibold'
                  : 'text-[var(--ink-storefront)] hover:bg-[var(--surface-storefront-soft)]'
              }`}
            >
              <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-[var(--surface-storefront-soft)]">
                <img src={product.imageUrl} alt="" className="h-full w-full object-cover" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{product.title}</p>
                <p className="mt-0.5 text-[13px] text-[var(--muted)]">{product.variantLabel}</p>
              </div>
              <span className="text-base font-extrabold tabular text-[var(--ink-storefront)]">{formatPaisa(product.pricePaisa)}</span>
            </a>
          ))}
          {results.length === 0 && (
            <p role="status" className="px-4 py-3 text-base text-[var(--ink-secondary)]">
              No products found for &ldquo;{query.trim()}&rdquo;. Try another search.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

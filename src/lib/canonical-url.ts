/**
 * The one address of a page: no trailing slash, which is how every link and both
 * sitemaps write it. A prerendered page is built at the slash form and answers to
 * both, so without this its canonical named a different address than its own links.
 */
export function canonicalUrl(pathname: string, origin: string): string {
  return new URL(pathname.replace(/\/+$/, "") || "/", origin).href;
}

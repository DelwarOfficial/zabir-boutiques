import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { BLOG_POSTS, postsNewestFirst, formatPostDate } from '@/data/blog-posts';
import { blogUrls, generateSitemap } from '../src/lib/maintenance/sitemap';

const read = (path: string) => readFileSync(path, 'utf8');
const OFF_SCALE = /uppercase|text-\[(?:[0-9]|1[0-2])(?:\.\d+)?px\]|\btext-xs\b|\btext-sm\b|\btext-2xl\b|\btext-4xl\b|\btext-5xl\b/;
const CHROME = /shell-card|rounded-(?:xl|2xl|3xl|lg|md)\b|shadow-(?:sm|md|lg|xl)\b|shadow-\[|\bchip\b|\bfade-up\b|\bstagger\b|→|bg-brand/;

const index = 'src/pages/blog/index.astro';
const post = 'src/pages/blog/[slug].astro';
const entry = 'src/components/blog/PostEntry.astro';
const pages = [index, post, entry];

describe('the blog list and its dates', () => {
  it('shows the newest post first and leaves the data as it was', () => {
    const order = postsNewestFirst().map((p) => p.slug);
    expect(order[0]).toBe('dhaka-delivery-tips');
    expect(order).toHaveLength(BLOG_POSTS.length);
    expect(BLOG_POSTS[0].slug).toBe('cotton-saree-care');
  });

  it('writes a date as a shopper reads it, from the calendar date alone', () => {
    // Read from the text, not from a Date: midnight in one timezone is the evening before in another.
    expect(formatPostDate('2026-05-12')).toBe('12 May 2026');
    expect(formatPostDate('2026-05-28')).toBe('28 May 2026');
    expect(formatPostDate('2026-01-01')).toBe('1 January 2026');
  });

  it("leaves a date it cannot read alone, so one bad row cannot stop the build", () => {
    expect(formatPostDate('soon')).toBe('soon');
    expect(formatPostDate('')).toBe('');
    expect(formatPostDate('2026-13-01')).toBe('2026-13-01');
    expect(formatPostDate('2026-05-32')).toBe('2026-05-32');
  });
});

describe('the blog pages', () => {
  it('has an index at /blog, built once with the posts', () => {
    expect(existsSync(index)).toBe(true);
    expect(read(index)).toMatch(/export const prerender = true/);
    expect(read(post)).toMatch(/export const prerender = true/);
  });

  it('keeps to the page type scale and drops the small label above the title and card chrome', () => {
    for (const file of pages) {
      const src = read(file);
      expect(src, `${file}: off the type scale`).not.toMatch(OFF_SCALE);
      expect(src, `${file}: card chrome`).not.toMatch(CHROME);
    }
    expect(read(post)).not.toMatch(/uppercase|tracking-\[|text-\[10px\]/);
  });

  it('puts the title first, in the page\'s one English h1', () => {
    expect(read(post)).toMatch(/<h1 lang="en"[^>]*>\{post\.title\}<\/h1>/);
    expect(read(index)).toMatch(/<h1 id="blog-title" lang="en"[^>]*>Blog<\/h1>/);
  });

  it('makes each post title a 44px target, on a tablet where the title fits on one line too', () => {
    // tap-44 sets a minimum height, which only a flex or block link can honour.
    expect(read(entry)).toMatch(/<a href=\{`\/blog\/\$\{post\.slug\}`\} class="tap-44 inline-flex /);
  });

  it('fills a desktop first screen: the intro and the two posts run the width of the column', () => {
    // No honest photograph exists for these posts, so the page is set in type; the type has to reach across.
    const src = read(index);
    expect(src).toMatch(/<p lang="en" data-reveal class="mt-4 max-w-5xl text-xl /);
    expect(src).toMatch(/<ul data-reveal-group class="[^"]*md:grid-cols-2[^"]*">/);
  });

  it('sets a post\'s one sentence as its lead: the larger text size from a tablet up, and the text size on a phone', () => {
    // At 30px on a 390px screen the sentence runs to four lines; at 20px it holds to three.
    expect(read(post)).toMatch(/<p data-reveal class="mt-8 text-xl leading-relaxed text-\[var\(--ink\)\] md:text-3xl md:leading-snug">\{post\.excerpt\}<\/p>/);
  });

  it('keeps a section heading above the items under it: "More posts" is larger than the post it lists', () => {
    // The site sets section headings at 30px and the things they list smaller.
    expect(read(entry)).toContain('size === "small" ? { title: "text-xl", text: "text-base" } : { title: "text-3xl", text: "text-xl" }');
    expect(read(post)).toContain('<PostEntry post={other} size="small" />');
    expect(read(index)).toContain('<PostEntry post={post} />');
  });

  it('sets the collections apart from the list above them', () => {
    expect(read(index)).toMatch(/<section aria-labelledby="blog-title" class="pb-8 md:pb-12">/);
    expect(read(post)).toMatch(/<article lang="en" class="max-w-5xl pb-8 md:pb-12">/);
  });

  it('shows the date as words inside a machine-readable time element, never as a raw data date', () => {
    expect(read(entry)).toMatch(/<time datetime=\{post\.publishedAt\}>\{formatPostDate\(post\.publishedAt\)\}<\/time>/);
    expect(read(post)).toMatch(/<time datetime=\{post\.publishedAt\}>/);
    for (const file of pages) expect(read(file), file).not.toMatch(/>\s*\{post\.publishedAt\}\s*</);
  });

  it('takes every word from the posts data, so nothing is invented on the page', () => {
    for (const file of pages) {
      expect(read(file), file).toContain('blog-posts');
    }
    const invented = /Cotton Sarees|Delivery Tips|min read|reading time|Written by/;
    expect(read(index)).not.toMatch(invented);
    expect(read(entry)).not.toMatch(invented);
  });

  it('lists every post from the index, newest first', () => {
    const src = read(index);
    expect(src).toContain('postsNewestFirst()');
    expect(src).toMatch(/\{posts\.map\(\(post\) => <PostEntry post=\{post\} \/>\)\}/);
  });

  it('leads a reader on: back to the blog from a post, on to the other posts, and on to the collections', () => {
    const src = read(post);
    expect(src).toContain('href="/blog"');
    expect(src).toContain('More posts');
    expect(src).toContain('<OtherCollections exclude="" title="Collections" />');
    expect(read(index)).toContain('<OtherCollections exclude="" title="Collections" />');
  });

  it('lists only the other posts under "More posts"', () => {
    expect(read(post)).toContain("other.slug !== post.slug");
  });

  it('does not repeat the canonical link the layout already puts in the head', () => {
    expect(read(post)).not.toContain('rel="canonical"');
    expect(read('src/layouts/RootLayout.astro')).toContain('<link rel="canonical" href={canonicalUrl} />');
  });

  it('never nests a main inside the layout\'s main', () => {
    for (const file of pages) expect(read(file), file).not.toContain('<main');
  });

  it('is reachable: the footer links to the blog', () => {
    expect(read('src/components/shell/Footer.astro')).toContain('{ href: "/blog", label: "Blog" }');
  });
});

// Only the edges are faked (D1 and R2); the XML is built by the real code.
function fakeDb(): D1Database {
  return {
    prepare: () => ({
      all: async () => ({ results: [] }),
      bind: () => ({ run: async () => ({ success: true }) }),
    }),
  } as unknown as D1Database;
}

describe('the sitemap', () => {
  it('lists the blog and every post, each last changed when it was published', () => {
    const urls = blogUrls('https://zabirboutiques.com');
    expect(urls[0]).toContain('<loc>https://zabirboutiques.com/blog</loc>');
    for (const p of BLOG_POSTS) {
      expect(urls.join('\n')).toContain(`<loc>https://zabirboutiques.com/blog/${p.slug}</loc><lastmod>${p.publishedAt}</lastmod>`);
    }
    expect(urls).toHaveLength(BLOG_POSTS.length + 1);
  });

  it('is written by the nightly job', async () => {
    const put: { key: string; body: string }[] = [];
    const media = { put: async (key: string, body: string) => { put.push({ key, body }); } } as unknown as R2Bucket;
    const result = await generateSitemap(fakeDb(), media);
    expect(put[0].key).toBe('sitemap.xml');
    expect(put[0].body).toContain('<loc>https://zabirboutiques.com/blog</loc>');
    expect(put[0].body).toContain('<loc>https://zabirboutiques.com/blog/cotton-saree-care</loc>');
    // The home page, then the blog and its posts: the fake catalog is empty.
    expect(result.urls).toBe(1 + blogUrls('https://zabirboutiques.com').length);
  });

  it('is in the fallback a visitor gets before the nightly one has run', () => {
    expect(read('src/pages/sitemap.xml.ts')).toContain('blogUrls(site)');
  });
});

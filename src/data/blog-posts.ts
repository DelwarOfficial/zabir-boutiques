export type BlogPost = {
  slug: string;
  title: string;
  excerpt: string;
  publishedAt: string;
  category: string;
};

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: 'cotton-saree-care',
    title: 'How to Care for Cotton Sarees',
    excerpt: 'Simple washing and storage tips to keep boutique cotton sarees fresh for years.',
    publishedAt: '2026-05-12',
    category: 'Care Guide',
  },
  {
    slug: 'dhaka-delivery-tips',
    title: 'Inside Dhaka Delivery Tips',
    excerpt: 'What to expect for inside-Dhaka boutique deliveries and how we pack fragile pieces.',
    publishedAt: '2026-05-28',
    category: 'Shipping',
  },
];

/** The posts newest first. Leaves the list above in the order it was written. */
export function postsNewestFirst(posts: readonly BlogPost[] = BLOG_POSTS): BlogPost[] {
  return [...posts].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * "2026-05-12" becomes "12 May 2026". The date is read from its own text and
 * not turned into a Date first, because midnight in one timezone is the
 * evening before in another. A date that does not look like YYYY-MM-DD is
 * shown as it is, so one bad row cannot stop the build.
 */
export function formatPostDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const month = MONTHS[Number(match[2]) - 1];
  const day = Number(match[3]);
  if (!month || day < 1 || day > 31) return isoDate;
  return `${day} ${month} ${match[1]}`;
}
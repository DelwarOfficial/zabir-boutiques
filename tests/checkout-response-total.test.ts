import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the created-order response', () => {
  it('includes the calculated total in normal and post-order-failure response objects', () => {
    const source = readFileSync('src/pages/api/checkout.ts', 'utf8');
    const responses = [...source.matchAll(/const response = \{([\s\S]*?)\n\s*\};/g)];
    expect(responses).toHaveLength(2);
    for (const response of responses) {
      expect(response[1]).toContain('total_paisa: totalPaisa');
    }
    expect(source).toContain('JSON.stringify(response)');
  });

  it('selects and returns the persisted total when recovering a processing idempotency record', () => {
    const source = readFileSync('src/pages/api/checkout.ts', 'utf8');
    const recovery = source.slice(source.indexOf("if (existing.status === 'processing' && existing.orderId)"), source.indexOf("if (existing.status === 'processing')"));
    expect(recovery).toMatch(/SELECT[^`]*total_paisa/);
    expect(recovery).toContain('total_paisa: order.total_paisa');
  });
});

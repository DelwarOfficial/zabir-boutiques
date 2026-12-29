import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { COD_LIMIT_DEFAULT_PAISA, COD_LIMIT_SETTING_KEY } from '../src/lib/cod-limit';
import { PUBLIC_SETTINGS_DEFAULTS, codLimitNote, codLimitPaisa } from '../src/lib/public-settings';

const read = (file: string) => readFileSync(file, 'utf8');

describe('the cash-on-delivery limit is one setting, shown before the order is placed', () => {
  it('the server reads the limit from one key with one default, and the public settings carry the same', () => {
    const limits = read('src/lib/cod-limits.ts');
    expect(limits).toContain('COD_LIMIT_SETTING_KEY');
    expect(limits).toContain('COD_LIMIT_DEFAULT_PAISA');
    expect(COD_LIMIT_SETTING_KEY).toBe('commerce.max_cod_value_paisa');
    expect(COD_LIMIT_DEFAULT_PAISA).toBe(500_000);
    expect(PUBLIC_SETTINGS_DEFAULTS[COD_LIMIT_SETTING_KEY]).toBe('500000');
  });

  it('reads the limit as paisa, and refuses to guess from anything else', () => {
    expect(codLimitPaisa({ [COD_LIMIT_SETTING_KEY]: '500000' })).toBe(500_000);
    expect(codLimitPaisa({ [COD_LIMIT_SETTING_KEY]: ' 700000 ' })).toBe(700_000);
    expect(codLimitPaisa({})).toBeNull();
    expect(codLimitPaisa({ [COD_LIMIT_SETTING_KEY]: '' })).toBeNull();
    expect(codLimitPaisa({ [COD_LIMIT_SETTING_KEY]: '0' })).toBeNull();
    expect(codLimitPaisa({ [COD_LIMIT_SETTING_KEY]: '-5' })).toBeNull();
    expect(codLimitPaisa({ [COD_LIMIT_SETTING_KEY]: '5000.5' })).toBeNull();
    expect(codLimitPaisa({ [COD_LIMIT_SETTING_KEY]: 'soon' })).toBeNull();
  });

  it('says the limit in one sentence, the total with delivery, and nothing when it is not known', () => {
    expect(codLimitNote({ [COD_LIMIT_SETTING_KEY]: '500000' })).toBe('Cash on delivery is available for orders up to ৳5,000 in total, delivery included.');
    expect(codLimitNote({})).toBe('');
  });

  it('the cart drawer, the cart page and checkout all print that sentence from the settings', () => {
    expect(read('src/islands/CartDrawer.tsx')).toContain('codLimitNote(');
    expect(read('src/islands/CartContent.tsx')).toContain('codLimitNote(');
    expect(read('src/islands/GuestCheckout.tsx')).toContain('codLimitNote(');
  });

  it('checkout says when the total is over the limit', () => {
    expect(read('src/islands/GuestCheckout.tsx')).toMatch(/above the cash-on-delivery limit/);
  });
});

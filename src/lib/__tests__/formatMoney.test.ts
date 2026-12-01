import { describe, expect, it } from 'vitest';
import { formatMoney } from '../formatCurrency';

describe('formatMoney', () => {
  it('keeps rupees in Indian grouping, with or without a currency', () => {
    expect(formatMoney(150000.5, 'INR')).toBe('₹1,50,000.50');
    expect(formatMoney(450, null)).toBe('₹450');
  });

  it('shows other currencies in their own symbol', () => {
    expect(formatMoney(212.2, 'USD')).toBe('$212.20');
    expect(formatMoney(212.2, 'usd')).toBe('$212.20');
  });

  it('falls back to the code for a currency Intl does not know', () => {
    expect(formatMoney(5, 'XYZ1')).toBe('XYZ1 5.00');
  });
});

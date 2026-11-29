/**
 * en-AU renders AUD as a bare "$"; the demo copy is "A$42.50" so the currency is unambiguous.
 */
export function formatCents(cents: number, currency: string): string {
  return new Intl.NumberFormat('en-AU', { style: 'currency', currency })
    .formatToParts(cents / 100)
    .map((part) => (part.type === 'currency' && currency === 'AUD' ? 'A$' : part.value))
    .join('');
}

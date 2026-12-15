import type { Offer } from '@/shared/offers';
import type { Stock } from '@/shared/warehouse';
import { countsFor, indexBookings } from './catalog';

const date = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'medium' });

export function offerSummary(offer: Offer) {
  return offer.manager + ' · ' + date.format(Date.parse(offer.created)) + ' МСК';
}

export function remainingFor(offer: Offer, stock: Stock) {
  const held = indexBookings(stock);
  const items = new Map(stock.items.map(item => [item.id, item]));
  const needed = new Map<string, number>();
  for (const line of offer.lines) {
    const key = line.product + line.enclosed;
    needed.set(key, (needed.get(key) ?? 0) + line.quantity);
  }
  return offer.lines.map(line => {
    const item = items.get(line.product);
    const free = !item || item.archived ? 0 : countsFor(item, held.get(line.product), line.enclosed).free;
    return { free, enough: free >= (needed.get(line.product + line.enclosed) ?? 0) };
  });
}

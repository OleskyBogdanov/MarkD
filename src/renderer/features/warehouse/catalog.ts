import type { ExcelCatalog, ExcelCatalogSheet } from '@/shared/excelCatalog';
import type { Item, Stock } from '@/shared/warehouse';
import type { ExcelProductChoice } from '@/renderer/domain/excel/excelTableFill';

type Held = { enclosed: number; open: number };

// Hundredths of a percent. Keep comma input and avoid floating-point percentages.
export function parseDiscount(input: string): number | null {
  if (!input.trim()) return 0;
  const parts = /^(\d{1,6})(?:[,.](\d{0,2}))?$/.exec(input.trim());
  return parts ? Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0')) : null;
}

export function indexBookings(stock: Stock): Map<string, Held> {
  const index = new Map<string, Held>();
  for (const row of stock.bookings) {
    const held = index.get(row.product) ?? { enclosed: 0, open: 0 };
    held[row.enclosed ? 'enclosed' : 'open'] += row.remaining;
    index.set(row.product, held);
  }
  return index;
}

export function countsFor(item: Item, held?: Held, enclosed?: boolean) {
  const sum = (open: number, covered: number) => enclosed === undefined ? open + covered : enclosed ? covered : open;
  const total = sum(item.openStock, item.enclosedStock);
  const reserved = sum(held?.open ?? 0, held?.enclosed ?? 0);
  return { total, reserved, free: total - reserved };
}

export const availability = (stock: Stock, item: Item, enclosed?: boolean) =>
  countsFor(item, indexBookings(stock).get(item.id), enclosed);

export type WarehouseChoice = ExcelProductChoice & { details: Item['details'] };

export function changedChoices(sheet: ExcelCatalogSheet, choices: readonly WarehouseChoice[]) {
  const products = new Map(sheet.products.map(product => [product.id, product]));
  return choices.filter(({ productId, details, variant, withAvr }) => {
    const product = products.get(productId);
    const price = variant === 'enclosed' ? 'enclosedPriceKopecks' : 'openPriceKopecks';
    return !product || product.model !== details.model || product.engineModel !== details.engineModel ||
      product.engineBrand !== details.engineBrand || product[price] === null || product[price] !== details[price] ||
      (withAvr && (product.avrPriceKopecks === null || product.avrPriceKopecks !== details.avrPriceKopecks));
  });
}

export type ReservationDraft = { product: string; model: string; enclosed: boolean; quantity: string };

export function toggleReservation(stock: Stock, current: ReservationDraft[], item: Item, preferOpen = false): ReservationDraft[] {
  if (current.some(line => line.product === item.id)) {
    return current.filter(line => line.product !== item.id);
  }
  const held = indexBookings(stock).get(item.id);
  if (item.archived || countsFor(item, held).free <= 0) return current;
  const openAvailable = item.details.openPriceKopecks !== null && countsFor(item, held, false).free > 0;
  const enclosedAvailable = item.details.enclosedPriceKopecks !== null && countsFor(item, held, true).free > 0;
  if (!openAvailable && !enclosedAvailable) return current;
  const enclosed = enclosedAvailable && !(preferOpen && openAvailable);
  return [...current, { product: item.id, model: item.details.model, enclosed, quantity: '1' }];
}

export function toCatalog(stock: Stock, selected: string[]): ExcelCatalog {
  const ids = new Set(selected);
  const held = indexBookings(stock);
  return {
    fileName: 'Свободный остаток на момент выбора. Вставка в КП не создаёт бронь.',
    sheets: [{
      id: 'warehouse', name: 'Склад',
      products: stock.items.filter(item => !item.archived && ids.has(item.id))
        .map((item, index) => ({
          ...item.details, id: item.id, sourceRow: index + 1, issues: [],
          openStock: countsFor(item, held.get(item.id), false).free,
          enclosedStock: countsFor(item, held.get(item.id), true).free
        }))
    }]
  };
}

export const shortageWarnings = (sheet: ExcelCatalogSheet, choices: readonly ExcelProductChoice[]): string[] => {
  const products = new Map(sheet.products.map(item => [item.id, item]));
  return choices.flatMap(choice => {
    const product = products.get(choice.productId);
    if (!product) return [];
    const free = (choice.variant === 'enclosed' ? product.enclosedStock : product.openStock) ?? 0;
    return choice.quantity > free
      ? [product.model + ': свободно ' + free + ' из ' + choice.quantity + ', не хватает ' + (choice.quantity - free) + ' шт.']
      : [];
  });
};

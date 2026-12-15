import { z } from 'zod';
import type { KpProject } from './projectSchema.js';

export const maxDiscountBps = 500;
export const offerCode = z.string().regex(/^KP-\d{4}-\d{6}$/);
export const offerLine = z.object({
  product: z.uuid(), model: z.string().min(1).max(120), enclosed: z.boolean(),
  quantity: z.int().positive().max(1_000_000), base: z.int().nonnegative(),
  avr: z.int().nonnegative().nullable(), discountBps: z.int().min(0).max(maxDiscountBps), price: z.int().nonnegative()
});
export const offerCursor = z.object({ code: offerCode, created: z.iso.datetime() });
export const offerSchema = offerCursor.extend({
  manager: z.string().min(1).max(150), lines: z.array(offerLine).min(1).max(500), booked: z.boolean()
});
export const offerPage = z.object({ offers: z.array(offerSchema).max(20), more: z.boolean() });
export const offerLookup = z.union([
  z.strictObject({ code: offerCode }), z.strictObject({ digest: z.string().regex(/^[a-f0-9]{64}$/) })
]);
export type OfferLine = z.infer<typeof offerLine>;
export type Offer = z.infer<typeof offerSchema>;
export type OfferLookup = z.infer<typeof offerLookup>;
export type OfferPage = z.infer<typeof offerPage>;
export type OfferCursor = z.infer<typeof offerCursor>;

// Work from the project, before pagination duplicates headers and splits table rows.
export function collectOfferLines(project: KpProject): OfferLine[] {
  const visible = new Set(project.layers.filter(layer => layer.visible).map(layer => layer.id));
  const result: OfferLine[] = [];
  for (const page of project.pages) {
    for (const table of page.elements.filter(e => e.type === 'table' && visible.has(e.layerId))
      .sort((a,b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)) {
      if (table.type !== 'table') continue;
      for (const row of table.rows) {
        if (!row.warehouse) continue;
        const { line, fields } = row.warehouse;
        if (fields.some(field => row.cells[field.index]?.text !== field.text)) {
          throw new Error('В таблице изменена позиция ' + line.model +
            '. Чтобы сохранить верные данные КП, отмените правку или добавьте строку из склада заново.');
        }
        result.push(line);
      }
    }
  }
  if (result.length > 500) throw new Error('Для одного КП можно выбрать до 500 складских позиций.');
  return result;
}

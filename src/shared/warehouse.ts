import { z } from 'zod';
import { offerCode, offerCursor, offerLookup, maxDiscountBps, type OfferPage, type Offer } from './offers.js';
export { maxDiscountBps };
import { excelCatalogProductSchema } from './excelCatalog.js';

export const maxAttachment = 64 * 1024 * 1024;
// Temporary public HTTP endpoint. Remove this exception when the warehouse switches to HTTPS.
export const warehouseIp = '185.149.146.87';
export const warehouseOrigin = 'http://' + warehouseIp;

export function isDirectWarehouse(value: string): boolean {
  const address = value.trim().toLowerCase();
  return address === warehouseIp || [warehouseOrigin, warehouseOrigin + ':80'].some(
    origin => address === origin || address === origin + '/'
  );
}

const id = z.uuid();
const login = z.string().trim().min(1).max(80);
const password = z.string().min(1).max(256);
const name = z.string().trim().min(1).max(150);
const quantity = z.int().nonnegative();
const filename = z.string().regex(/^[^/\\:\p{Cc}]{1,180}\.(pdf|markd)$/iu);
const version = z.int().nonnegative();
const user = z.object({ id, version, login, name, admin: z.boolean(), enabled: z.boolean() });
const details = excelCatalogProductSchema.omit({
  id: true, sourceRow: true, issues: true, openStock: true, enclosedStock: true
});
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const item = z.object({
  id, version, details, specification: digest.nullish(), openStock: quantity, enclosedStock: quantity, archived: z.boolean()
});
const booking = z.object({
  id, product: id, employee: id, manager: name, client: z.string().max(200), enclosed: z.boolean(),
  quantity, remaining: quantity, expires: z.iso.datetime(), filename: filename.nullable(), offerCode: offerCode.nullish()
});
const excessDiscount = z.int().gt(maxDiscountBps).max(99_999_999);
const discountAlert = z.object({ id, manager: name, basisPoints: excessDiscount, created: z.iso.datetime() });
const eventKind = z.enum(['receipt', 'shipment', 'reservation', 'cancel', 'expiry']);
const cursor = z.object({ key: z.string().min(1).max(40), occurred: z.iso.datetime() });
export const historySchema = z.object({
  events: z.array(cursor.extend({
    kind: eventKind, model: z.string().max(120), enclosed: z.boolean(), quantity: quantity.positive(),
    employee: name.nullable(), client: z.string().max(200).nullable()
  })).max(50),
  more: z.boolean()
});
export type HistoryPage = z.infer<typeof historySchema>;
export type HistoryCursor = z.infer<typeof cursor>;
export const stockSchema = z.object({
  user, items: z.array(item), bookings: z.array(booking), staff: z.array(user),
  discountAlerts: z.array(discountAlert).max(20).optional()
});
const reservationLine = z.object({ product: id, enclosed: z.boolean(), quantity: quantity.positive() });
export const warehouseCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('login'), server: z.string().max(512), login, password }),
  z.object({ action: z.literal('stock') }),
  z.object({ action: z.literal('offerHistory'), search: z.string().max(120), before: offerCursor.nullable() }),
  z.object({ action: z.literal('lookupOffer'), lookup: offerLookup }),
  z.object({ action: z.literal('downloadOffer'), code: offerCode }),
  z.object({ action: z.literal('reserveOffer'), requestId: id, lookup: offerLookup, client: z.string().trim().min(1).max(200) }),
  z.object({ action: z.literal('history'), kind: z.union([eventKind, z.literal('all')]),
    search: z.string().max(120), before: cursor.nullable() }),
  z.object({ action: z.literal('reportDiscount'), requestId: id, basisPoints: excessDiscount }),
  z.object({ action: z.literal('readDiscount'), id }),
  z.object({ action: z.literal('logout') }),
  z.object({ action: z.literal('reserve'), requestId: id, client: z.string().trim().min(1).max(200),
    lines: z.array(reservationLine).min(1).refine(lines => new Set(lines.map(line => line.product)).size === lines.length),
    file: z.object({ name: filename, bytes: z.instanceof(Uint8Array)
      .refine(value => value.byteLength > 0 && value.byteLength <= maxAttachment) }).optional() }),
  z.object({ action: z.literal('cancel'), id }),
  z.object({ action: z.literal('specification'), product: id, digest }),
  z.object({ action: z.literal('uploadSpecification'), product: id, version, bytes: z.instanceof(Uint8Array)
    .refine(value => value.byteLength > 0 && value.byteLength <= 12 * 1024 * 1024) }),
  z.object({ action: z.literal('download'), id }),
  z.object({ action: z.literal('movements'), requestId: id, product: id, enclosed: z.boolean(),
    delta: z.int().min(-1000000).max(1000000).refine(value => value !== 0), reservation: id.nullable() }),
  details.extend({ action: z.literal('products'), id: id.nullable(), version: version.nullable(), archived: z.boolean() }),
  user.extend({ action: z.literal('staff'), id: id.nullable(), version: version.nullable(), password: z.string().max(256) })
]);
export type Stock = z.infer<typeof stockSchema>;
export type Item = z.infer<typeof item>;
export type Booking = z.infer<typeof booking>;
export type Employee = z.infer<typeof user>;
export type WarehouseCommand = z.infer<typeof warehouseCommand>;
export type WarehouseResult = {
  offer?: Offer; offerPage?: OfferPage;
  stock?: Stock; history?: HistoryPage; pdf?: Uint8Array; error?: string; signedOut?: boolean; saved?: boolean;
};

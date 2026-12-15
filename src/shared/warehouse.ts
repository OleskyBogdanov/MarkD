import { z } from 'zod';
import { excelCatalogProductSchema } from './excelCatalog.js';

export const maxAttachment = 64 * 1024 * 1024;
const id = z.uuid();
const login = z.string().trim().min(1).max(80);
const password = z.string().min(1).max(256);
const name = z.string().trim().min(1).max(150);
const quantity = z.int().nonnegative();
const filename = z.string().regex(/^[^/\\:\p{Cc}]{1,180}\.(pdf|markd)$/iu);
const user = z.object({ id, login, name, admin: z.boolean(), enabled: z.boolean() });
const details = excelCatalogProductSchema.omit({
  id: true, sourceRow: true, issues: true, openStock: true, enclosedStock: true
});
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const item = z.object({
  id, details, specification: digest.nullish(), openStock: quantity, enclosedStock: quantity, archived: z.boolean()
});
const booking = z.object({
  id, product: id, employee: id, manager: name, client: z.string().max(200), enclosed: z.boolean(),
  quantity, remaining: quantity, expires: z.iso.datetime(), filename: filename.nullable()
});
export const stockSchema = z.object({
  user, items: z.array(item), bookings: z.array(booking), staff: z.array(user)
});
const reservationLine = z.object({ product: id, enclosed: z.boolean(), quantity: quantity.positive() });
export const warehouseCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('login'), server: z.string().max(512), login, password }),
  z.object({ action: z.literal('stock') }),
  z.object({ action: z.literal('logout') }),
  z.object({ action: z.literal('reserve'), client: z.string().trim().min(1).max(200),
    lines: z.array(reservationLine).min(1).refine(lines => new Set(lines.map(line => line.product)).size === lines.length),
    file: z.object({ name: filename, bytes: z.instanceof(Uint8Array)
      .refine(value => value.byteLength > 0 && value.byteLength <= maxAttachment) }).optional() }),
  z.object({ action: z.literal('cancel'), id }),
  z.object({ action: z.literal('specification'), product: id, digest }),
  z.object({ action: z.literal('uploadSpecification'), product: id, bytes: z.instanceof(Uint8Array)
    .refine(value => value.byteLength > 0 && value.byteLength <= 12 * 1024 * 1024) }),
  z.object({ action: z.literal('download'), id }),
  z.object({ action: z.literal('movements'), product: id, enclosed: z.boolean(),
    delta: z.int().min(-1000000).max(1000000).refine(value => value !== 0), reservation: id.nullable() }),
  details.extend({ action: z.literal('products'), id: id.nullable(), archived: z.boolean() }),
  user.extend({ action: z.literal('staff'), id: id.nullable(), password: z.string().max(256) })
]);
export type Stock = z.infer<typeof stockSchema>;
export type Item = z.infer<typeof item>;
export type Booking = z.infer<typeof booking>;
export type Employee = z.infer<typeof user>;
export type WarehouseCommand = z.infer<typeof warehouseCommand>;
export type WarehouseResult = { stock?: Stock; pdf?: Uint8Array; error?: string; signedOut?: boolean; saved?: boolean };

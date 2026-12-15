import type { WarehouseCommand, WarehouseResult } from '@/shared/warehouse';

export type Save = (command: WarehouseCommand) => Promise<WarehouseResult>;

export const field = (form: FormData, key: string): string => String(form.get(key) ?? '').trim();

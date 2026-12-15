import { describe, expect, it } from 'vitest';
import { stockSchema, warehouseCommand } from '@/shared/warehouse';
import { createStockMatcher } from '../search';
import { availability, parseDiscount, shortageWarnings, toCatalog, toggleReservation } from '../catalog';
import { calculateLinePrice, prepareExcelRows } from '@/renderer/domain/excel/excelTableFill';

const createStockFilter = (search: string) => {
  const match = createStockMatcher(search);
  return (item: Parameters<typeof match>[0]) => match(item) !== undefined;
};

const id = '070da870-8a66-4db4-bfcb-686a24c1cf17';
const stock = stockSchema.parse({
  user: { id, version: 0, login: 'user', name: 'Иван', admin: false, enabled: true },
  staff: [],
  items: [{
    id, version: 0, archived: false, openStock: 5, enclosedStock: 3,
    details: { model: 'AD-20-R', engineBrand: 'Ricardo', engineModel: 'ZH4100D',
      openPriceKopecks: null, enclosedPriceKopecks: 51589900, avrPriceKopecks: 4500000, avrRating: '100А',
      nominalPowerKw: '20', enclosedWeightKg: '800', enclosedDimensionsMm: '2200 × 950 × 1350' }
  }],
  bookings: [{ id, product: id, employee: id, enclosed: true, client: 'Клиент',
    manager: 'Иван', quantity: 3, remaining: 2, expires: '2026-12-16T21:00:00Z', filename: null }]
});

describe('Склад', () => {
  it('применяет скидку к комплекту с АВР и округляет один раз за единицу', () => {
    expect(parseDiscount('0')).toBe(0);
    expect(parseDiscount('2,5')).toBe(250);
    expect(parseDiscount('5.01')).toBe(501);
    expect(parseDiscount('-3')).toBeNull();
    expect(parseDiscount('5,001')).toBeNull();
    expect(calculateLinePrice(100, 10, 2, 500)).toEqual({ price: 105, total: 210, discount: 5 });
    expect(calculateLinePrice(Number.MAX_SAFE_INTEGER, 1, 1, 0)).toBeNull();
    const sheet = toCatalog(stock, [id]).sheets[0];
    const choices = [{ productId: id, quantity: 2, withAvr: true, variant: 'enclosed' as const }];
    const row = prepareExcelRows(sheet, choices, 500)[0];
    expect(row.offerLine).toBeUndefined();
    expect(prepareExcelRows(sheet, choices, 500, 'warehouse')[0].offerLine).toEqual({
      product: id, model: 'AD-20-R', enclosed: true, base: 51589900, avr: 4500000,
      price: 53285405, quantity: 2, discountBps: 500
    });
    expect(row.price.replace(/\s/g, '')).toBe('532854,05р.');
    expect(row.total.replace(/\s/g, '')).toBe('1065708,10р.');
    for (const invalid of [-1, 501, 1.5, NaN]) {
      expect(() => prepareExcelRows(sheet, choices, invalid)).toThrow('Скидка');
    }
  });
  it('учитывает остаток брони только для соответствующего исполнения', () => {
    expect(availability(stock, stock.items[0])).toEqual({ total: 8, reserved: 2, free: 6 });
    expect(availability(stock, stock.items[0], true).free).toBe(1);
    expect(availability(stock, stock.items[0], false).free).toBe(5);
  });
  it('предупреждает о нехватке и переносит все позиции с АВР в КП', () => {
    const sheet = toCatalog(stock, [id]).sheets[0];
    const choice = { productId: id, quantity: 5, withAvr: true, variant: 'enclosed' as const };
    expect(shortageWarnings(sheet, [choice])[0]).toContain('не хватает 4 шт.');
    expect(shortageWarnings(sheet, [{ ...choice, quantity: 1 }])).toEqual([]);
    expect(prepareExcelRows(sheet, [choice])[0].total.replace(/\s/g, '')).toEqual('2804495р.');
    expect(stock.items[0].enclosedStock).toBe(3);
  });
  it('сочетает части модели, двигателя, исполнения, цены и характеристик в любом порядке', () => {
    for (const query of ['AD20R ZH41', 'АД-20-R', 'Кожух rICArdo 20 kW', '515 899 ₽', '45 000 руб.',
      '20кВт АВР 800 кг', '2200х950х1350', '2200 × 950 × 1350 мм', 'до 515 899 рублей', 'от 510000 до 515 899', 'цена >= 515899', 'AD-20 515 899']) {
      expect(createStockFilter(query)(stock.items[0]), query).toBe(true);
    }
    for (const query of ['2 кВт', '0 кВт', 'Ricardo открытая', 'до 515 898', 'от 515900', '<515899', '>515899']) {
      expect(createStockFilter(query)(stock.items[0]), query).toBe(false);
    }
  });
  it('сопоставляет цену, массу и габариты с одним и тем же исполнением', () => {
    const item = { ...stock.items[0], details: { ...stock.items[0].details,
      openPriceKopecks: 30000000, openWeightKg: '650', openDimensionsMm: '1250 × 750 × 980' } };
    for (const search of ['кожух до 400 000', 'открытая от 500000', 'открытая 800 кг',
      'кожух 300 000 ₽', 'кожух 1250х750х980', '650 кг от 500000', 'до 400 000 ₽ 800 кг']) {
      expect(createStockFilter(search)(item), search).toBe(false);
    }
    for (const search of ['кожух 800 кг', 'открытая до 400000', 'АД-20-R 515 899 ₽', '650 кг до 400000']) {
      expect(createStockFilter(search)(item), search).toBe(true);
    }
  });

  it('сохраняет количество других моделей при снятии отметки и выбирает свободное исполнение', () => {
    const first = stock.items[0];
    const second = { ...first, id: 'another', enclosedStock: 0,
      details: { ...first.details, model: 'B', openPriceKopecks: 123000 } };
    const selected = toggleReservation(stock, [], first);
    const both = toggleReservation(stock, [{ ...selected[0], quantity: '2' }], second);
    expect(both.map(line => line.enclosed)).toEqual([true, false]);
    const remaining = toggleReservation(stock, both, second);
    expect(remaining).toEqual([{ product: id, model: 'AD-20-R', enclosed: true, quantity: '2' }]);
    expect(toggleReservation(stock, remaining, { ...second, openStock: 0 })).toEqual(remaining);
  });
  it('проверяет команды IPC и вложения', () => {
    const line = { product: id, enclosed: true, quantity: 1 };
    const input = { action: 'reserve', requestId: id, lines: [line], client: 'Клиент' };
    const other = { ...line, product: '411bf6fc-7696-40c3-85b5-9262255a9eca' };
    expect(warehouseCommand.safeParse({ ...input, lines: [line, other] }).success).toBe(true);
    for (const lines of [[], [line, line], [line, { ...other, quantity: 0 }], [{ ...line, quantity: 0.1 }]]) {
      expect(warehouseCommand.safeParse({ ...input, lines }).success).toBe(false);
    }
    expect(warehouseCommand.safeParse(input).success).toBe(true);
    for (const patch of [{ action: 'fetch' }, { client: ' ' },
      { file: { name: '../offer.pdf', bytes: new Uint8Array(2) } },
      { file: { name: 'offer.exe', bytes: new Uint8Array(2) } }]) {
      expect(warehouseCommand.safeParse({ ...input, ...patch }).success).toBe(false);
    }
  });
});

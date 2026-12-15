import type { Item } from '@/shared/warehouse';

const normalize = (text: string): string => text.toLowerCase().replaceAll('ё', 'е')
  .replace(/^ад(?=[\s-]*\d)/u, 'ad').replace(/kw/g, 'квт').replace(/kva/g, 'ква')
  .replace(/(\d)\s*[хx×*]\s*(?=\d)/gu, '$1x')
  .replace(/(\d),(?=\d)/g, '$1.')
  .replace(/[^\p{L}\d.]+/gu, '');

const amount = (text: string): number => Math.round(Number(text.replace(/\s/g, '').replace(',', '.')) * 100);

export function createStockMatcher(search: string): (item: Item) => 'enclosed' | 'open' | undefined {
  let min = 0;
  let max = Infinity;
  let hasBudget = false;
  const terms = search.toLowerCase()
    .replace(/(^|[\s<>≤≥=])(\d{1,3}(?:\s+\d{3})+)(?!\d)/gu,
      (_, prefix: string, digits: string) => prefix + digits.replace(/\s/g, ''))
    .replace(/(?:^|\s)(?:цена\s*)?(до|от|<=|>=|<|>|≤|≥)\s*(\d+(?:[.,]\d{1,2})?)(?:\s*(?:₽|руб(?:лей|ля)?\.?))?/gu,
      (_, op: string, value: string) => {
        hasBudget = true;
        if (['от', '>=', '≥', '>'].includes(op)) min = Math.max(min, amount(value) + Number(op === '>'));
        else max = Math.min(max, amount(value) - Number(op === '<'));
        return ' ';
      })
    .replace(/(\d)\s*[хx×*]\s*(?=\d)/gu, '$1x')
    .replace(/(\d+(?:[.,]\d+)?)\s+(квт|ква|kw|kva|кг|мм)/gu, '$1$2')
    .replace(/\s*(?:₽|руб(?:лей|ля)?\.?)(?=\s|$)/gu, ' ')
    .split(/\s+/).map(normalize).filter(Boolean);

  return ({ details: p, openStock, enclosedStock }) => {
    if (!hasBudget && !terms.length) {
      if (p.enclosedPriceKopecks !== null) return 'enclosed';
      return p.openPriceKopecks !== null ? 'open' : undefined;
    }
    const common = [
      p.model, p.engineBrand, p.engineModel, p.alternatorModel, p.avrRating,
      p.nominalPowerKw, p.nominalPowerKva, p.standbyPowerKw,
      p.nominalPowerKw && p.nominalPowerKw + ' кВт', p.standbyPowerKw && p.standbyPowerKw + ' кВт',
      p.nominalPowerKva && p.nominalPowerKva + ' кВА', String(openStock + enclosedStock),
      ...(p.avrPriceKopecks === null ? [] : ['АВР', String(p.avrPriceKopecks / 100)])
    ].map(normalize);
    // All terms and price bounds must describe the same purchasable configuration.
    const matches = (price: number | null, variant: string, weight: string, dimensions: string) => {
      if (price === null || price < min || price > max) return false;
      const values = common.concat([
        variant, String(price / 100), weight, dimensions,
        weight && weight + ' кг', dimensions && dimensions + ' мм'
      ].map(normalize));
      return terms.every(term => /^\d+(?:\.\d+)?(?:квт|ква|кг)$/u.test(term)
        ? values.includes(term)
        : values.some(value => value.includes(term)));
    };
    if (matches(p.enclosedPriceKopecks, 'кожух', p.enclosedWeightKg, p.enclosedDimensionsMm)) return 'enclosed';
    if (matches(p.openPriceKopecks, 'открытая', p.openWeightKg, p.openDimensionsMm)) return 'open';
    return undefined;
  };
}

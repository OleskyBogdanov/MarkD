import type { FormEvent } from 'react';
import type { Item } from '@/shared/warehouse';
import { field, type Save } from './fields';

const specs = {
  model: 'Модель ДГУ', engineBrand: 'Марка двигателя', engineModel: 'Модель двигателя',
  nominalPowerKw: 'Номинальная мощность, кВт', nominalPowerKva: 'Номинальная мощность, кВА',
  standbyPowerKw: 'Резервная мощность, кВт', alternatorModel: 'Альтернатор',
  openDimensionsMm: 'Габариты открытой, мм', enclosedDimensionsMm: 'Габариты в кожухе, мм',
  openWeightKg: 'Масса открытой, кг', enclosedWeightKg: 'Масса в кожухе, кг', avrRating: 'Ток АВР, А'
};
const prices = {
  openPriceKopecks: 'Открытая, ₽', enclosedPriceKopecks: 'В кожухе, ₽', avrPriceKopecks: 'АВР, ₽'
};

export const ProductForm = ({ item, save }: { item?: Item; save: Save }) => {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const price = (key: string) => field(form, key) ? Math.round(Number(field(form, key)) * 100) : null;
    const values = Object.fromEntries(Object.keys(specs).map(key => [key, field(form, key)])) as Record<keyof typeof specs, string>;
    save({ action: 'products', id: item?.id ?? null, version: item?.version ?? null, archived: form.has('archived'), ...values,
      openPriceKopecks: price('openPriceKopecks'), enclosedPriceKopecks: price('enclosedPriceKopecks'),
      avrPriceKopecks: price('avrPriceKopecks') });
  };
  return <form onSubmit={submit}>
    <h3>{item ? 'Карточка модели' : 'Новая модель'}</h3>
    <div className="wh-grid">
      {(Object.keys(specs) as (keyof typeof specs)[]).map(key =>
        <label key={key}>{specs[key]}
          <input name={key} required={['model', 'engineBrand', 'engineModel'].includes(key)}
            maxLength={key === 'model' ? 120 : 4096} defaultValue={item?.details[key]} />
        </label>)}
      {(Object.keys(prices) as (keyof typeof prices)[]).map(key => {
        const value = item?.details[key];
        return <label key={key}>{prices[key]}
          <input name={key} type="number" step="0.01" min="0" defaultValue={value == null ? '' : value / 100} />
        </label>;
      })}
    </div>
    <p>Укажите цену хотя бы одного исполнения. Поступление оформляется отдельно.</p>
    {item && <label className="wh-check"><input name="archived" type="checkbox" defaultChecked={item.archived} />
      В архиве (только при нулевом остатке)</label>}
    <button className="wh-primary">Сохранить модель</button>
  </form>;
};

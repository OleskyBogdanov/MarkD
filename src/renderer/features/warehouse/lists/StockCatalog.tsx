import { useState } from 'react';
import { SpecificationDialog } from '../../specifications/SpecificationDialog';
import { SpecificationUploadDialog } from '../../specifications/SpecificationUploadDialog';
import type { Save } from '../forms/fields';
import { Check, FileText, Search } from 'lucide-react';
import type { Item, Stock } from '@/shared/warehouse';
import { calculateLinePrice, formatExcelMoney, type ExcelProductChoice } from '@/renderer/domain/excel/excelTableFill';
import type { Panel } from '../forms/WarehousePanel';
import { countsFor, indexBookings, type WarehouseChoice } from '../catalog';
import { createStockMatcher } from '../search';
import './stock-catalog.css';

type Props = {
  stock: Stock;
  save: Save;
  admin: boolean;
  search: string;
  onSearch: (value: string) => void;
  selected: WarehouseChoice[];
  discountBps: number;
  onSelect: (choices: WarehouseChoice[]) => void;
  reservationIds: ReadonlySet<string>;
  onReserve: (item: Item, preferOpen: boolean) => void;
  open: (panel: Panel) => void;
};

type ChoiceProps = {
  item: Item;
  choice?: WarehouseChoice;
  defaultVariant: ExcelProductChoice['variant'];
  change: (choice?: ExcelProductChoice) => void;
};

function ProposalChoice({ item, choice, change, defaultVariant }: ChoiceProps) {
  const { model, avrPriceKopecks } = item.details;
  const invalid = !!choice && (!Number.isSafeInteger(choice.quantity) || choice.quantity < 1 || choice.quantity > 1_000_000);
  return <div className="wh-choice">
    <input type="checkbox" checked={!!choice} aria-label={'Выбрать ' + model}
      onChange={event => change(event.currentTarget.checked ? {
        productId: item.id, variant: defaultVariant,
        quantity: 1, withAvr: false
      } : undefined)} />
    {choice && <>
      <input type="number" min={1} max={1_000_000} step={1} value={Number.isFinite(choice.quantity) ? choice.quantity : ''}
        aria-invalid={invalid} aria-label={'Количество ' + model}
        onChange={event => change({ ...choice, quantity: event.currentTarget.valueAsNumber })} />
      {avrPriceKopecks !== null && <label title={'АВР + ' + formatExcelMoney(avrPriceKopecks) + ' ₽'}>
        <input type="checkbox" aria-label={'С АВР ' + model} checked={choice.withAvr}
          onChange={event => change({ ...choice, withAvr: event.currentTarget.checked })} />С АВР
      </label>}
    </>}
  </div>;
}

function CatalogPrice({ base, choice, avr, discountBps }: {
  base: number; choice?: WarehouseChoice; avr: number | null; discountBps: number;
}) {
  const extra = choice?.withAvr ? avr : 0;
  const perUnit = choice && choice.quantity > 1 ? '/шт.' : '';
  const line = choice && extra !== null && calculateLinePrice(base, extra, choice.quantity, discountBps);
  return <div className="wh-variant wh-line-price">
    <span>{formatExcelMoney(base)} ₽</span>
    {choice?.withAvr && avr !== null && <small>АВР +{formatExcelMoney(avr)} ₽{perUnit}</small>}
    {line && discountBps > 0 && <small>Скидка −{formatExcelMoney(line.discount)} ₽{perUnit}</small>}
    {line && choice && (choice.withAvr || discountBps > 0 || choice.quantity > 1) &&
      <strong>Итого{choice.quantity > 1 ? ' × ' + choice.quantity : ''} · {formatExcelMoney(line.total)} ₽</strong>}
  </div>;
}

export function StockCatalog({ stock, save, admin, search, onSearch, selected, discountBps, onSelect, reservationIds, onReserve, open }: Props) {
  const [dialog, setDialog] = useState<{ item: Item; mode: 'view' | 'upload' }>();
  const closeDialog = () => setDialog(undefined);
  const products = stock.items.filter(item => !item.archived || admin);
  const match = createStockMatcher(search);
  const visible = products.flatMap(item => {
    const variant = match(item);
    return variant ? [{ item, variant }] : [];
  });
  const heldByModel = indexBookings(stock);
  const total = products.reduce((sum, item) => sum + item.openStock + item.enclosedStock, 0);
  const held = stock.bookings.reduce((sum, booking) => sum + booking.remaining, 0);
  const selection = new Map(selected.map(choice => [choice.productId, choice]));

  return <>
    <div className="wh-summary">
      <label className="wh-search">
        <Search size={17} aria-hidden="true" />
        <input type="search" value={search} onChange={event => onSearch(event.target.value)}
          aria-label="Поиск по складу" placeholder="Модель, характеристики, цена или «до 1 500 000»" />
      </label>
      <span>На складе <b>{total}</b></span>
      <span className="wh-reserved">В брони <b>{held}</b></span>
      <span className="wh-available">Свободно <b>{total - held}</b></span>
      {admin && <button className="wh-primary" onClick={() => open({ kind: 'product' })}>Новая модель</button>}
    </div>
    <table className="wh-catalog" aria-label="Остатки генераторов">
      <thead><tr>
        <th>Модель ДГУ</th><th>ТТХ</th><th>Двигатель</th><th>Исполнение</th><th>Цена</th>
        <th>Всего</th><th>В брони</th><th>Свободно</th>
        {!admin && <th className="wh-qty">В КП, шт.</th>}<th>Действия</th>
      </tr></thead>
      <tbody>{visible.map(({ item, variant }) => {
        const { id, details: p } = item;
        const counts = countsFor(item, heldByModel.get(id));
        const pending = reservationIds.has(id);
        const choice = admin ? undefined : selection.get(id);
        const change = (next?: ExcelProductChoice) => {
          const others = selected.filter(c => c.productId !== id);
          if (!next) return onSelect(others);
          const quantityOnly = choice && choice.variant === next.variant && choice.withAvr === next.withAvr;
          onSelect([...others, { ...next, details: quantityOnly ? choice.details : p }]);
        };
        const variants = [
          { id: 'enclosed', name: 'Кожух', price: p.enclosedPriceKopecks },
          { id: 'open', name: 'Открытая', price: p.openPriceKopecks }
        ].filter((variant): variant is { id: string; name: string; price: number } => variant.price !== null);
        const displayed = variants.filter(v => !choice || v.id === choice.variant).map(v => ({
          ...v, ...countsFor(item, heldByModel.get(id), v.id === 'enclosed')
        }));
        return <tr key={id} data-selected={!!choice}>
          <th scope="row">{p.model}
            <small>{item.archived ? 'В архиве' : p.nominalPowerKw && p.nominalPowerKw + ' кВт'}</small>
          </th>
          <td><div className="wh-spec-actions">
            {item.specification && <button className="wh-spec" aria-haspopup="dialog"
              aria-label={'Просмотреть ТТХ ' + p.model} title="Открыть PDF"
              onClick={() => setDialog({ item, mode: 'view' })}>
              <FileText size={17} aria-hidden="true" />
            </button>}
            {admin && <button className="wh-spec-change" aria-haspopup="dialog"
              aria-label={(item.specification ? 'Заменить ТТХ ' : 'Загрузить ТТХ ') + p.model}
              onClick={() => setDialog({ item, mode: 'upload' })}>
              {item.specification ? 'Заменить' : 'Загрузить'}
            </button>}
            {!item.specification && !admin && <span aria-label="ТТХ отсутствуют">—</span>}
          </div></td>
          <td>{p.engineBrand}<small>{p.engineModel}</small></td>
          <td>{choice && variants.length > 1 ?
            <select aria-label={'Исполнение ' + p.model} value={choice.variant}
              onChange={event => change({ ...choice, variant: event.target.value === 'open' ? 'open' : 'enclosed' })}>
              {variants.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select> : displayed.length ? displayed.map(v =>
              <div className="wh-variant" key={v.id}>{v.name}</div>) : 'Недоступно'}
          </td>
          <td className="wh-price">{displayed.map(v => <CatalogPrice key={v.id} base={v.price}
            choice={choice} avr={p.avrPriceKopecks} discountBps={discountBps} />)}</td>
          {(['total', 'reserved', 'free'] as const).map(field => <td key={field}>
            {displayed.map(v => <div key={v.id} className="wh-variant">
              {displayed.length > 1 && <span className="sr-only">{v.name} </span>}
              {field === 'free' ? <strong className={v.free ? 'wh-free' : 'wh-zero'}>{v.free}</strong>
                : field === 'reserved' ? <span className={v.reserved ? 'wh-held' : 'wh-zero'}>{v.reserved}</span>
                : v.total}
            </div>)}
          </td>)}
          {!admin && <td><ProposalChoice item={item} choice={choice} change={change}
            defaultVariant={variant} /></td>}
          <td>{admin ? <>
            <button onClick={() => open({ kind: 'product', item })}>Изменить</button>
            {!item.archived && <button onClick={() => open({ kind: 'move', item })}>Приход / расход</button>}
          </> : <button className="wh-reserve" disabled={!pending && counts.free <= 0} aria-pressed={pending}
            title={pending ? 'Бронь ещё не оформлена. Нажмите, чтобы снять отметку' : 'Выбрать для брони'}
            onClick={() => onReserve(item, (choice?.variant ?? variant) === 'open')}>
            {pending && <Check size={15} aria-hidden="true" />}
            {pending ? 'Забронировано' : 'Забронировать'}
          </button>}</td>
        </tr>;
      })}</tbody>
    </table>
    {dialog?.mode === 'view' && <SpecificationDialog item={dialog.item} onClose={closeDialog}
      onReplace={admin ? () => setDialog({ item: dialog.item, mode: 'upload' }) : undefined} />}
    {admin && dialog?.mode === 'upload' && <SpecificationUploadDialog item={dialog.item} save={save} onClose={closeDialog} />}
    {!visible.length && <p>Нет подходящих моделей</p>}
  </>;
}

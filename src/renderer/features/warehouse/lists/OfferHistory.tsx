import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import type { Offer, OfferCursor, OfferPage } from '@/shared/offers';
import type { Stock } from '@/shared/warehouse';
import { formatExcelMoney } from '@/renderer/domain/excel/excelTableFill';
import type { Save } from '../forms/fields';
import { offerSummary, type remainingFor } from '../offerDetails';
import './offers.css';

const rubles = (value: number) => formatExcelMoney(value) + ' ₽';
const percent = (bps: number) => (bps / 100).toLocaleString('ru-RU') + '%';

export function OfferDetails({ offer, availability }: {
  offer: Offer; availability?: ReturnType<typeof remainingFor>;
}) {
  const total = offer.lines.reduce((sum, line) => sum + line.quantity * line.price, 0);
  const saved = offer.lines.reduce((sum, line) => sum + line.quantity * (line.base + (line.avr ?? 0) - line.price), 0);
  return <>
    <table className="wh-offer-lines" aria-label={'Состав ' + offer.code}>
      <thead><tr><th>Модель ДГУ</th><th>Кол-во</th>{availability && <th>Свободно</th>}
        <th>Цена без скидки</th><th>Скидка</th><th>Цена за шт.</th><th>Сумма</th></tr></thead>
      <tbody>{offer.lines.map((line, i) => <tr key={i}>
        <th scope="row">{line.model}<small>{line.enclosed ? 'Кожух' : 'Открытая'}{line.avr !== null && ' · с АВР'}</small></th>
        <td>{line.quantity} шт.</td>
        {availability && <td data-shortage={!availability[i].enough}>{availability[i].free} шт.</td>}
        <td>{rubles(line.base)}{line.avr !== null && <small>АВР +{rubles(line.avr)}</small>}</td>
        <td>{percent(line.discountBps)}</td>
        <td>{rubles(line.price)}</td><td><strong>{rubles(line.quantity * line.price)}</strong></td>
      </tr>)}</tbody>
    </table>
    <div className="wh-offer-total">Скидка {rubles(saved)} <strong>Итого по складу {rubles(total)}</strong></div>
  </>;
}

type Props = { stock: Stock; onExpired: () => void; save: Save; reserve: (offer: Offer) => void };

export function OfferHistory({ stock, onExpired, save, reserve }: Props) {
  const [search, setSearch] = useState('');
  const [pages, setPages] = useState<OfferCursor[]>([]);
  const [result, setResult] = useState<OfferPage>();
  const [error, setError] = useState('');
  const before = pages.at(-1) ?? null;
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      const response = await window.desktop.warehouse({ action: 'offerHistory', search, before }).catch(() => null);
      if (!active) return;
      if (response?.signedOut) return onExpired();
      setError(response?.offerPage ? '' : response?.error || 'Не удалось загрузить историю КП.');
      setResult(response?.offerPage);
    }, search ? 220 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [before, search, stock, onExpired]);

  function go(next: OfferCursor[]) {
    setPages(next);
    setResult(undefined);
    setError('');
  }
  const last = result?.offers.at(-1);
  return <>
    <div className="wh-summary">
      <label className="wh-search">
        <Search size={17} aria-hidden="true" />
        <input type="search" aria-label="Поиск по истории КП"
          placeholder={stock.user.admin ? 'Номер КП, сотрудник или модель' : 'Номер КП или модель'}
          value={search} maxLength={120} onChange={event => { setSearch(event.target.value); go([]); }} />
      </label>
      {!stock.user.admin && <span>Только мои КП</span>}
      <div className="wh-page">
        <button aria-label="Предыдущая страница" disabled={!pages.length}
          onClick={() => go(pages.slice(0, -1))}><ChevronLeft size={16} aria-hidden="true" /></button>
        <span aria-live="polite">Стр. {pages.length + 1}</span>
        <button aria-label="Следующая страница" disabled={!result?.more || !last}
          onClick={() => last && go([...pages, { code: last.code, created: last.created }])}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
    {error ? <p role="alert">{error}</p> : !result ? <p role="status">Загрузка КП…</p> :
      !result.offers.length ? <p role="status">{search ? 'Ничего не найдено' :
        stock.user.admin ? 'Здесь появятся PDF, сформированные в MarkD с позициями из склада.' :
          'Здесь появятся ваши КП после экспорта PDF с позициями из склада в настольном MarkD.'}</p> :
        result.offers.map(offer => {
          const discounts = [...new Set(offer.lines.map(line => percent(line.discountBps)))];
          const total = offer.lines.reduce((sum, line) => sum + line.quantity * line.price, 0);
          return <details key={offer.code} className="wh-offer">
            <summary>
              <strong>{offer.code}</strong>
              <span>{offerSummary(offer)}</span>
              <span>{offer.lines.length} поз.</span>
              <span>Скидка {discounts.length === 1 ? discounts[0] : 'по позициям'}</span>
              <strong>{rubles(total)}</strong>
            </summary>
            <OfferDetails offer={offer} />
            <div className="wh-offer-actions">
              <button onClick={() => void save({ action: 'downloadOffer', code: offer.code })}>
                <Download size={15} aria-hidden="true" /> Скачать PDF
              </button>
              {offer.booked ? <span>Есть бронь или отгрузка</span> :
                <button className="wh-primary" onClick={() => reserve(offer)}>Добавить бронь по КП</button>}
            </div>
          </details>;
        })}
  </>;
}

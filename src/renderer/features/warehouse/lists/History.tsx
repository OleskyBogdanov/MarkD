import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { HistoryCursor, HistoryPage, Stock } from '@/shared/warehouse';
import './history.css';

const kinds = {
  all: 'Все операции', receipt: 'Пополнение', shipment: 'Отгрузка',
  reservation: 'Бронь', cancel: 'Снятие брони', expiry: 'Бронь истекла'
};
type Kind = keyof typeof kinds;
const date = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'Europe/Moscow'
});

export function History({ stock, onExpired }: { stock: Stock; onExpired: () => void }) {
  const [kind, setKind] = useState<Kind>('all');
  const [search, setSearch] = useState('');
  const [pages, setPages] = useState<HistoryCursor[]>([]);
  const [result, setResult] = useState<HistoryPage>();
  const [error, setError] = useState('');
  const before = pages.at(-1) ?? null;

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      const response = await window.desktop.warehouse({ action: 'history', kind, search, before }).catch(() => null);
      if (!active) return;
      if (response?.signedOut) return onExpired();
      setError(response?.history ? '' : response?.error || 'Не удалось загрузить историю. Нажмите «Обновить».');
      setResult(response?.history);
    }, search ? 220 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [before, kind, search, stock, onExpired]);

  function go(next: HistoryCursor[]) {
    setPages(next);
    setResult(undefined);
    setError('');
  }
  const last = result?.events.at(-1);
  return <>
    <div className="wh-summary">
      <label className="wh-search">
        <Search size={17} aria-hidden="true" />
        <input type="search" aria-label="Поиск по истории" placeholder="Модель, сотрудник или клиент"
          value={search} maxLength={120} onChange={event => { setSearch(event.target.value); go([]); }} />
      </label>
      <select aria-label="Тип операции" value={kind}
        onChange={event => { setKind(event.target.value as Kind); go([]); }}>
        {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <div className="wh-page">
        <button aria-label="Предыдущая страница" disabled={!pages.length}
          onClick={() => go(pages.slice(0, -1))}><ChevronLeft size={16} aria-hidden="true" /></button>
        <span aria-live="polite">Стр. {pages.length + 1}</span>
        <button aria-label="Следующая страница" disabled={!result?.more || !last}
          onClick={() => last && go([...pages, { key: last.key, occurred: last.occurred }])}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
    {error ? <p role="alert">{error}</p> : !result ? <p role="status">Загрузка истории…</p> :
      !result.events.length ? <p role="status">Операций не найдено</p> :
        <table aria-label="История операций" className="wh-history">
          <thead><tr><th>Дата и время, МСК</th><th>Операция</th><th>Модель ДГУ</th>
            <th>Кол-во, шт.</th><th>Сотрудник</th><th>Клиент</th></tr></thead>
          <tbody>{result.events.map(row => <tr key={row.key}>
            <td><time dateTime={row.occurred}>{date.format(Date.parse(row.occurred))}</time></td>
            <td><span className="wh-event" data-kind={row.kind}>{kinds[row.kind]}</span></td>
            <th scope="row">{row.model}<small>{row.enclosed ? 'Кожух' : 'Открытая'}</small></th>
            <td>{row.quantity}</td>
            <td>{row.employee ?? (row.kind === 'expiry' ? 'Автоматически' : 'Не указан')}</td>
            <td>{row.client ?? '—'}</td>
          </tr>)}</tbody>
        </table>}
  </>;
}

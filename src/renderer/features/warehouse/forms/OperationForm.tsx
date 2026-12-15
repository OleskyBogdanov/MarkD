import { useState, type FormEvent } from 'react';
import type { Booking, Item, Stock } from '@/shared/warehouse';
import { availability } from '../catalog';
import type { Save } from './fields';

type OperationProps = {
  mode: 'move' | 'ship';
  stock: Stock;
  item: Item;
  booking?: Booking;
  save: Save;
};

export const OperationForm = ({ mode, stock, item, booking, save }: OperationProps) => {
  const [requestId] = useState(() => crypto.randomUUID());
  const [enclosed, setEnclosed] = useState(booking?.enclosed ?? item.details.enclosedPriceKopecks !== null);
  const [outgoing, setOutgoing] = useState(mode === 'ship');
  const free = availability(stock, item, enclosed).free;
  const limit = booking?.remaining ?? (outgoing ? free : 1_000_000);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const quantity = Number(new FormData(event.currentTarget).get('quantity'));
    save({ action: 'movements', requestId, product: item.id, enclosed,
      delta: outgoing ? -quantity : quantity, reservation: booking?.id ?? null });
  };
  return <form className="wh-stack" onSubmit={submit}>
    <h3>{mode === 'move' ? 'Движение товара' : 'Отгрузка из брони'} · {item.details.model}</h3>
    {mode === 'move' && <label>Операция<select value={outgoing ? 'out' : 'in'}
      onChange={event => setOutgoing(event.target.value === 'out')}>
      <option value="in">Поступление</option><option value="out">Отгрузка свободного остатка</option>
    </select></label>}
    <label>Исполнение<select disabled={!!booking} value={enclosed ? 'enclosed' : 'open'}
      onChange={event => setEnclosed(event.target.value === 'enclosed')}>
      <option value="enclosed" disabled={item.details.enclosedPriceKopecks === null}>Кожух</option>
      <option value="open" disabled={item.details.openPriceKopecks === null}>Открытая</option>
    </select></label>
    <p>{booking ? booking.client + ' · В брони ' + booking.remaining : 'Свободно ' + free} шт.</p>
    <label>Количество<input name="quantity" type="number" required min={1} max={limit} defaultValue={1} /></label>
    <button disabled={limit <= 0} className="wh-primary">
      {outgoing ? 'Отгрузить' : 'Принять на склад'}
    </button>
  </form>;
};

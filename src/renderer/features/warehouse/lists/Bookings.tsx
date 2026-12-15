import type { Stock } from '@/shared/warehouse';
import type { Panel } from '../forms/WarehousePanel';
import type { Save } from '../forms/fields';

const expiry = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'medium' });

type Props = { stock: Stock; open: (panel: Panel) => void; save: Save };

export const Bookings = ({ stock, open, save }: Props) => {
  const items = new Map(stock.items.map(item => [item.id, item]));
  return <>
    <div className="wh-offer-actions">
      <p>Активные брони · Дата окончания включительно, по Москве</p>
      <button className="wh-primary" onClick={() => open({ kind: 'offer' })}>Добавить бронь по КП</button>
    </div>
    {!stock.bookings.length ? <p>Активных броней нет</p> :
      <table><thead><tr>
        <th>Модель ДГУ</th><th>Клиент</th><th>Менеджер</th><th>В брони</th><th>До</th><th>КП</th><th>Действия</th>
      </tr></thead><tbody>{stock.bookings.map(booking => {
        const item = items.get(booking.product);
        return <tr key={booking.id}>
          <th scope="row">{item?.details.model}<small>{booking.enclosed ? 'Кожух' : 'Открытая'}</small></th>
          <td>{booking.client}</td><td>{booking.manager}</td><td>{booking.remaining} из {booking.quantity}</td>
          <td>{expiry.format(Date.parse(booking.expires) - 1)}</td>
          <td>{booking.offerCode && <small>{booking.offerCode}</small>}{booking.filename ? <button title={booking.filename} onClick={() => void save({
            action: 'download', id: booking.id })}>Скачать {booking.filename.split('.').pop()}</button> : '—'}</td>
          <td>{stock.user.admin && item && <button onClick={() => open({ kind: 'ship', item, booking })}>Отгрузить</button>}
            {(stock.user.admin || stock.user.id === booking.employee) &&
              <button onClick={() => open({ kind: 'cancel', booking })}>Снять бронь</button>}</td>
        </tr>;
      })}</tbody></table>}
  </>;
};

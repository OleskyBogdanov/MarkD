import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { maxAttachment, type Stock } from '@/shared/warehouse';
import { countsFor, indexBookings, type ReservationDraft } from '../catalog';
import { field, type Save } from './fields';
import './reservation-dialog.css';

type Props = {
  lines: ReservationDraft[];
  stock: Stock;
  busy: boolean;
  error: string;
  save: Save;
  onChange: (lines: ReservationDraft[]) => void;
  onClose: () => void;
};

export function ReservationDialog({ lines, stock, busy, error, save, onChange, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [requestId] = useState(() => crypto.randomUUID());
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState('');
  const pending = busy || reading;
  const items = new Map(stock.items.map(item => [item.id, item]));
  const held = indexBookings(stock);
  const rows = lines.map(line => {
    const item = items.get(line.product);
    const enclosed = !!item && !item.archived && item.details.enclosedPriceKopecks !== null;
    const open = !!item && !item.archived && item.details.openPriceKopecks !== null;
    const free = item && (line.enclosed ? enclosed : open) ? countsFor(item, held.get(item.id), line.enclosed).free : 0;
    const quantity = Number(line.quantity);
    const valid = Number.isSafeInteger(quantity) && quantity > 0 && quantity <= free;
    return { line, model: item?.details.model ?? line.model, enclosed, open, free, quantity, valid };
  });
  const valid = rows.length > 0 && rows.every(row => row.valid);
  const total = rows.reduce((sum, row) => sum + row.quantity, 0);
  const change = (next: ReservationDraft) => onChange(lines.map(line => line.product === next.product ? next : line));

  useEffect(() => {
    const current = dialog.current;
    const trigger = document.activeElement;
    current?.showModal();
    return () => {
      current?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || !valid) return;
    const source = event.currentTarget;
    const form = new FormData(source);
    const attachment = form.get('file');
    const file = attachment instanceof File && attachment.name ? attachment : null;
    if (file && (file.size === 0 || file.size > maxAttachment || !/\.(pdf|markd)$/iu.test(file.name))) {
      setFileError('Выберите непустой PDF или MarkD размером до 64 МБ.');
      return;
    }
    setReading(true);
    try {
      const upload = file ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : undefined;
      if (!source.isConnected) return;
      save({ action: 'reserve', requestId, client: field(form, 'client'), file: upload,
        lines: rows.map(({ line, quantity }) => ({ product: line.product, enclosed: line.enclosed, quantity })) });
    } catch { setFileError('Не удалось прочитать файл. Выберите его заново.'); }
    finally { setReading(false); }
  };

  return <dialog ref={dialog} className="reservation-dialog" aria-labelledby={title}
    onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onClose();
    }}>
    <header>
      <h2 id={title}>{rows.length === 1 ? 'Бронирование · ' + rows[0].model : 'Бронирование генераторов (' + rows.length + ')'}</h2>
      <button className="wh-close" aria-label="Закрыть окно брони" disabled={busy} onClick={onClose}>
        <X size={18} aria-hidden="true" />
      </button>
    </header>
    <form onSubmit={event => void submit(event)} aria-busy={pending}>
      <div className="reservation-body" inert={pending}>
        <div className="reservation-items">
          {rows.map(({ line, model, enclosed, open, free, valid: rowValid }) =>
            <div key={line.product} className="reservation-item" role="group" aria-label={model}>
              <div><b>{model}</b>
                <small className={rowValid ? 'available' : 'shortage'} aria-live="polite">
                  {enclosed || open ? 'Свободно ' + free + ' шт.' : 'Модель недоступна'}
                </small>
              </div>
              <label>Исполнение
                <select value={line.enclosed ? 'enclosed' : 'open'} disabled={!enclosed && !open}
                  onChange={event => change({ ...line, enclosed: event.currentTarget.value === 'enclosed' })}>
                  <option value="enclosed" disabled={!enclosed}>Кожух</option>
                  <option value="open" disabled={!open}>Открытая</option>
                </select>
              </label>
              <label>Количество
                <input type="number" min={1} max={free} step={1} required value={line.quantity}
                  aria-invalid={!rowValid} onChange={event => change({ ...line, quantity: event.currentTarget.value })} />
              </label>
              {lines.length > 1 && <button type="button" className="wh-close" aria-label={'Убрать ' + model}
                onClick={() => onChange(lines.filter(item => item.product !== line.product))}>
                <X size={16} aria-hidden="true" />
              </button>}
            </div>)}
        </div>
        <label>Клиент<input name="client" autoComplete="off" maxLength={200} required pattern=".*\S.*" /></label>
        <label>Файл КП (необязательно, до 64 МБ)
          <input type="file" name="file" accept=".pdf,.markd" onChange={() => setFileError('')} />
        </label>
        <p>Менеджер · {stock.user.name}</p>
        <p>Бронь на 3 рабочих дня по календарю РФ без продления.</p>
      </div>
      <footer>
        {(fileError || error) && <span role="alert">{fileError || error}</span>}
        <span role="status">{pending ? 'Оформляем бронь…' : valid
          ? 'Всего генераторов · ' + total : 'Проверьте количество и свободный остаток.'}</span>
        <button type="submit" className="wh-primary" disabled={pending || !valid}>Забронировать</button>
      </footer>
    </form>
  </dialog>;
}

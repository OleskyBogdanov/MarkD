import { useState } from 'react';
import { FileUp } from 'lucide-react';
import { offerCode, type Offer, type OfferLookup } from '@/shared/offers';
import { maxAttachment, type Stock } from '@/shared/warehouse';
import { OfferDetails } from '../lists/OfferHistory';
import { offerSummary, remainingFor } from '../offerDetails';
import type { Save } from './fields';

type Props = { initial?: Offer; stock: Stock; save: Save };

export function OfferBooking({ initial, stock, save }: Props) {
  const [selected, setSelected] = useState<{ offer: Offer; lookup: OfferLookup } | undefined>(
    initial && { offer: initial, lookup: { code: initial.code } });
  const [code, setCode] = useState('');
  const [client, setClient] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const offer = selected?.offer;
  const availability = offer ? remainingFor(offer, stock) : [];
  const shortage = availability.some(item => !item.enough);

  async function lookup(ref: OfferLookup) {
    setError('');
    const response = await save({ action: 'lookupOffer', lookup: ref });
    if (response.offer) {
      setSelected({ offer: response.offer, lookup: ref });
      setRequestId(crypto.randomUUID());
    }
  }

  async function read(file: File) {
    if (reading || selected) return;
    if (!/\.pdf$/i.test(file.name) || !file.size || file.size > maxAttachment) {
      setError('Выберите исходный PDF до 64 МБ.');
      return;
    }
    setReading(true);
    try {
      // Match the exact bytes, without opening untrusted PDF content or sending another copy.
      const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      await lookup({ digest });
    } catch { setError('Не удалось прочитать PDF. Попробуйте указать номер КП.'); }
    finally { setReading(false); }
  }

  return <section className="wh-offer-form" onPaste={event => {
    const file = event.clipboardData.files[0];
    if (file && !selected) { event.preventDefault(); void read(file); }
  }}>
    <h3>Добавить бронь по КП</h3>
    {!selected ? <>
      <label className="wh-offer-drop" onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) void read(file); }}>
        <FileUp size={24} aria-hidden="true" />
        <strong>{reading ? 'Проверяем файл…' : 'Выберите, вставьте или перетащите PDF'}</strong>
        <span>Исходный файл из MarkD до 64 МБ</span>
        <input type="file" aria-label="PDF коммерческого предложения" accept="application/pdf,.pdf" disabled={reading}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void read(file);
          }} />
      </label>
      <form className="wh-offer-actions" onSubmit={event => {
        event.preventDefault();
        const value = code.trim().toUpperCase();
        if (!offerCode.safeParse(value).success) return setError('Укажите номер в формате KP-2026-001452.');
        void lookup({ code: value });
      }}>
        <label>Или введите номер КП
          <input value={code} placeholder="KP-2026-001452" maxLength={32}
            disabled={reading} onChange={event => setCode(event.target.value)} />
        </label>
        <button disabled={reading || !code.trim()}>Найти КП</button>
      </form>
      {!stock.user.admin && <p>По номеру доступны ваши КП. Для чужого КП нужен оригинал PDF.</p>}
      {error && <p role="alert">{error}</p>}
    </> : <>
      <div className="wh-offer-actions">
        <strong>{selected.offer.code}</strong>
        <span>{offerSummary(selected.offer)}</span>
        <button onClick={() => { setSelected(undefined); setCode(''); }}>Выбрать другое КП</button>
      </div>
      <OfferDetails offer={selected.offer} availability={availability} />
      {selected.offer.booked ? <p role="alert">По этому КП уже есть бронь или отгрузка.</p> :
        <form onSubmit={event => {
          event.preventDefault();
          if (!shortage && client.trim()) void save({ action: 'reserveOffer', lookup: selected.lookup, client, requestId });
        }}>
          {shortage && <p role="alert">Для брони всего КП недостаточно свободных единиц. Проверьте выделенные позиции.</p>}
          <div className="wh-offer-actions">
            <label>Компания<input required maxLength={200} value={client} placeholder="Название компании"
              onChange={event => setClient(event.target.value)} /></label>
            <button type="button" onClick={() => void save({ action: 'stock' })}>Обновить остатки</button>
            <button className="wh-primary" disabled={shortage || !client.trim()}>Забронировать</button>
          </div>
          <p>Бронь на три рабочих дня. Исходный PDF прикрепится автоматически.</p>
        </form>}
    </>}
  </section>;
}

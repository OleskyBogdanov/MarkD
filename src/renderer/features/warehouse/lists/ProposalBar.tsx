import { useRef, useState } from 'react';
import { ArrowRight, CalendarClock, X } from 'lucide-react';
import type { Stock } from '@/shared/warehouse';
import { prepareExcelRows } from '@/renderer/domain/excel/excelTableFill';
import { tableDestination } from '@/renderer/domain/excel/excelColumnMapping';
import { useEditorStore } from '@/renderer/store/useEditorStore';
import { fetchSpecification } from '../../specifications/pdf';
import { TableSettings } from '../../excel/TableSettings';
import { insertCatalogRows } from '../../excel/insertCatalogRows';
import { changedChoices, shortageWarnings, toCatalog, type WarehouseChoice } from '../catalog';
import type { useDiscount } from '../useDiscount';
import './proposal-bar.css';

type Props = {
  stock: Stock;
  choices: WarehouseChoice[];
  discount: ReturnType<typeof useDiscount>;
  sessionId: number;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
  onSelect: (choices: WarehouseChoice[]) => void;
  reservationModels: string[];
  onClearReservation: () => void;
  onReserve: () => void;
};

export function ProposalBar({
  stock, choices, discount, sessionId, busy, onBusy, onClose, onSelect, reservationModels, onClearReservation, onReserve
}: Props) {
  const project = useEditorStore(state => state.project);
  const { target, error } = tableDestination(project);
  const [failure, setFailure] = useState('');
  const inserting = useRef(false);
  const sheet = toCatalog(stock, choices.map(choice => choice.productId)).sheets[0];
  const items = new Map(stock.items.map(item => [item.id, item]));
  const missing = sheet.products.filter(product => !items.get(product.id)?.specification);
  const changed = changedChoices(sheet, choices);
  const warnings = changed.length ? [] : shortageWarnings(sheet, choices);
  const invalid = choices.some(c => !Number.isSafeInteger(c.quantity) || c.quantity < 1 || c.quantity > 1_000_000);
  const quantity = choices.reduce((sum, c) => sum + c.quantity, 0);
  const disabled = busy || !choices.length || changed.length > 0 || invalid || discount.invalid || !!error;
  const add = async (dialog: HTMLDialogElement | null) => {
    if (!dialog || disabled || inserting.current) return;
    inserting.current = true;
    setFailure('');
    onBusy(true);
    try {
      // The sheet is filtered to the selection in catalog order, independently of click order.
      const rows = prepareExcelRows(sheet, choices, discount.basisPoints, 'warehouse');
      let bytes = 0;
      for (const [index, product] of sheet.products.entries()) {
        const item = items.get(product.id);
        if (!item?.specification) continue;
        const spec = await fetchSpecification(item);
        bytes += spec.pdf.length;
        if (bytes > 64 * 1024 * 1024) throw new Error('С ТТХ размер КП превысит 64 МБ. Выберите меньше моделей.');
        rows[index].specification = spec;
      }
      await insertCatalogRows(sessionId, rows, dialog);
      onClose();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      inserting.current = false;
      onBusy(false);
    }
  };

  return <div className="proposal-bar" inert={busy}>
    {reservationModels.length > 0 && <div className="reservation-line" role="group" aria-label="Оформление брони">
      <CalendarClock size={18} aria-hidden="true" />
      <span role="status">
        <b>{reservationModels.length === 1 ? reservationModels[0] : 'Выбрано для брони · ' + reservationModels.length}</b>
        <span className="reservation-summary">{reservationModels.length === 1 ? 'Бронь требует подтверждения'
          : reservationModels.slice(0, 3).join(', ') + (reservationModels.length > 3 ? ' и ещё ' + (reservationModels.length - 3) : '')}</span>
      </span>
      <button className="wh-close" aria-label={reservationModels.length === 1 ? 'Снять отметку для брони' : 'Снять все отметки для брони'} onClick={onClearReservation}>
        <X size={16} aria-hidden="true" />
      </button>
      <button className="wh-primary" aria-haspopup="dialog" onClick={onReserve}>Забронировать</button>
    </div>}
    <div className="proposal-line">
      <TableSettings />
      {target && <span className="proposal-destination" title={target.label}>{target.label}</span>}
      <label className="proposal-discount">Скидка
        <span><input type="text" inputMode="decimal" aria-label="Скидка в КП, %" value={discount.text}
          aria-invalid={discount.invalid} aria-describedby={discount.invalid ? 'discount-error' : undefined}
          onFocus={event => event.currentTarget.select()}
          onChange={event => discount.change(event.target.value)} onBlur={discount.finish} />
          <span aria-hidden="true">%</span></span>
      </label>
      <div className="proposal-count" aria-live="polite">
        {choices.length > 0 && <>
          <button onClick={() => { onSelect([]); discount.change('0'); }}>Сбросить</button>
          <span>Выбрано моделей <b>{choices.length}</b>{!invalid && ' · ' + quantity + ' шт.'}</span>
        </>}
      </div>
      <button className="wh-primary" disabled={disabled}
        onClick={event => void add(event.currentTarget.closest('dialog'))}>
        Добавить в КП <ArrowRight size={16} aria-hidden="true" />
      </button>
    </div>
    {discount.error && <div role="alert" id="discount-error">{discount.error}</div>}
    {discount.retry && <div role="alert">Уведомление о превышении скидки не доставлено.{' '}
      <button onClick={discount.retry}>Отправить повторно</button></div>}
    {changed.length > 0 && <div role="alert">
      Изменились данные или цена, либо модель недоступна — {changed.map(c => c.details.model).join(', ')}.
      {' '}Проверьте выбор перед добавлением в КП.{' '}
      <button onClick={() => onSelect(choices.filter(choice => !changed.includes(choice)))}>Убрать изменённые позиции</button>
    </div>}
    {missing.length > 0 && <div className="wh-shortage" role="status">
      Будут добавлены без ТТХ — {missing.map(item => item.model).join(', ')}.
    </div>}
    {warnings.length > 0 && !invalid && <div className="wh-shortage" role="status">
      {warnings.join(' ')} Можно добавить всё количество.
    </div>}
    {(error || invalid || failure) && <div role="alert">
      {error || (invalid ? 'Укажите целое количество от 1 до 1 000 000.' : failure)}
    </div>}
  </div>;
}

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/renderer/components/ui/button';
import type { ExcelCatalog } from '@/shared/excelCatalog';
import { useEditorStore } from '@/renderer/store/useEditorStore';
import {
  prepareExcelRows, type ExcelProductChoice
} from '@/renderer/domain/excel/excelTableFill';
import { getExcelRowCells, tableDestination } from '@/renderer/domain/excel/excelColumnMapping';
import { ExcelProductRow } from './ExcelProductRow';
import { excelProductColumns } from './excelProductColumns';
import { TableSettings } from './TableSettings';
import { insertCatalogRows } from './insertCatalogRows';
import './excel-table-fill.css';

type ExcelTableFillDialogProps = {
  readonly catalog: ExcelCatalog;
  readonly sessionId: number;
  readonly onClose: () => void;
};

export const ExcelTableFillDialog = ({ catalog, sessionId, onClose }: ExcelTableFillDialogProps) => {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const project = useEditorStore(state => state.project);
  const { target, mapping, error: destinationError } = tableDestination(project);
  const [sheetId, setSheetId] = useState(catalog.sheets[0]?.id ?? '');
  const [choices, setChoices] = useState<readonly ExcelProductChoice[]>([]);
  const [submitError, setSubmitError] = useState('');
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const sheet = catalog.sheets.find(candidate => candidate.id === sheetId);
  let selectionError = '';
  let rows: ReturnType<typeof prepareExcelRows> = [];
  if (sheet && choices.length) {
    try { rows = prepareExcelRows(sheet, choices); }
    catch (error) { selectionError = error instanceof Error ? error.message : String(error); }
  }
  let mappingError = destinationError;
  let cells: readonly (readonly string[])[] = [];
  if (target && target.unavailableReason === null) {
    try { cells = getExcelRowCells(target.table, mapping, rows); }
    catch (error) { mappingError = error instanceof Error ? error.message : String(error); }
  }
  const canSubmit = rows.length > 0 && !selectionError && target?.unavailableReason === null && !mappingError;

  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  const close = (): void => {
    dialogRef.current?.close();
    onClose();
  };

  const submit = async (): Promise<void> => {
    if (!canSubmit || !target || submitting.current || !dialogRef.current) return;
    submitting.current = true;
    setPending(true);
    try {
      await insertCatalogRows(sessionId, rows, dialogRef.current);
      if (dialogRef.current?.open) onClose();
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : String(error));
      submitting.current = false;
      setPending(false);
    }
  };

  return <dialog ref={dialogRef} className="excel-fill-dialog"
    aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); close(); }}>
    <form className="excel-fill-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <header className="excel-fill-header">
        <h2 id={titleId}>Заполнить таблицу из Excel</h2>
        <p id={descriptionId}>{catalog.fileName}</p>
      </header>
      <div className="excel-fill-body" inert={pending}>
        {catalog.sheets.length > 1 ? <label className="excel-field">Лист Excel
          <select value={sheetId} onChange={event => {
            setSheetId(event.currentTarget.value); setChoices([]); setSubmitError('');
          }}>
            {catalog.sheets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label> : null}
        <section aria-label="Позиции Excel">
          <div className="excel-catalog-scroll" role="region" tabIndex={0} aria-label="Каталог Excel">
            <table className="excel-catalog-table">
              <caption className="sr-only">Позиции листа {sheet?.name}; цены в рублях, с НДС</caption>
              <thead><tr>
                <th scope="col">Модель ДГУ</th><th scope="col">Исполнение</th>
                <th scope="col">На складе</th>
                <th scope="col">Открытая: склад, шт.</th>
                <th scope="col">Кожух: склад, шт.</th>
                <th scope="col">Цена, ₽</th>
                <th scope="col">АВР</th><th scope="col">Количество</th>
                {excelProductColumns.map(column => <th key={column.key} scope="col">{column.label}</th>)}
                <th scope="col">Выбор</th>
              </tr></thead>
              <tbody>{sheet?.products.map(product => <ExcelProductRow key={product.id} product={product}
                choice={choices.find(choice => choice.productId === product.id)}
                onChange={next => {
                  setChoices(current => [
                    ...current.filter(choice => choice.productId !== product.id), ...(next ? [next] : [])
                  ]);
                  setSubmitError('');
                }} />)}</tbody>
            </table>
          </div>
        </section>
        <section className="excel-destination" aria-label="Куда вставить позиции">
          <div className="excel-target-row">
            <strong>{target?.label ?? 'Таблица не выбрана'}</strong>
            <TableSettings />
          </div>
          {mappingError && <p className="excel-field-error">{mappingError}</p>}
        </section>
        <section aria-label="Предпросмотр вставки" className="excel-fill-preview">
          <h3>Будет добавлено: {rows.length}</h3>
          <p className="excel-fill-note">АВР включается в цену. Сумма рассчитывается при вставке.</p>
          {cells.length && target ? <div className="excel-preview-scroll" role="region" tabIndex={0} aria-label="Значения для вставки">
            <table>
              <thead><tr>{target.columns.map(column =>
                <th key={column.id} scope="col">{column.label}</th>)}</tr></thead>
              <tbody>{cells.map((row, index) => <tr key={index}>
                {row.map((text, columnIndex) => <td key={target.columns[columnIndex].id}
                  className={mapping[target.columns[columnIndex].id].source === 'name'
                    ? 'excel-preview-name' : 'excel-preview-value'}>{text}</td>)}
              </tr>)}</tbody>
            </table>
          </div> : <p className="excel-fill-note">{rows.length
            ? 'Выберите таблицу и настройте заполнение её колонок.' : 'Выберите позиции из каталога.'}</p>}
        </section>
        <p className="excel-field-error" role="alert">{submitError || selectionError}</p>
      </div>
      <footer className="excel-fill-footer">
        <span role="status">Выбрано позиций: {choices.length}
        </span>
        <div>
          <Button type="button" variant="ghost" onClick={close}>Отмена</Button>
          <Button type="submit" className="excel-fill-submit" disabled={!canSubmit || pending} aria-busy={pending}>Готово</Button>
        </div>
      </footer>
    </form>
  </dialog>;
};

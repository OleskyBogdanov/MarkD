import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Settings2, X } from 'lucide-react';
import { Button } from '@/renderer/components/ui/button';
import { getExcelTableTargets } from '@/renderer/domain/excel/excelTableFill';
import { mappingForTable, validateExcelColumnMapping } from '@/renderer/domain/excel/excelColumnMapping';
import { useEditorStore } from '@/renderer/store/useEditorStore';
import { ExcelColumnSettings } from './ExcelColumnSettings';
import './table-settings.css';

export function TableSettings({ label = 'Настроить таблицу' }: { label?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" className="table-settings-trigger" variant="outline" aria-haspopup="dialog"
      onClick={() => setOpen(true)}>
      <Settings2 size={16} aria-hidden="true" />{label}
    </Button>
    {open && createPortal(<SettingsDialog onClose={() => setOpen(false)} />, document.body)}
  </>;
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const project = useEditorStore(state => state.project);
  const targets = getExcelTableTargets(project);
  const initial = targets.find(t => t.tableId === project.tableFill?.tableId && !t.unavailableReason)
    ?? targets.find(t => !t.unavailableReason);
  const [tableId, setTableId] = useState(initial?.tableId ?? '');
  const [mapping, setMapping] = useState(() => initial ? mappingForTable(project, initial) : {});
  const target = targets.find(t => t.tableId === tableId);
  let error = target?.unavailableReason ?? '';
  if (target && !error) {
    try { validateExcelColumnMapping(target.table.columns, mapping); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
  }
  useEffect(() => {
    const current = dialog.current;
    const trigger = document.activeElement;
    current?.showModal();
    return () => {
      current?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return <dialog ref={dialog} className="table-settings" aria-labelledby={titleId}
    onCancel={event => { event.stopPropagation(); event.preventDefault(); onClose(); }}>
    <form onSubmit={event => {
      event.stopPropagation();
      event.preventDefault();
      if (!target || error) return;
      useEditorStore.getState().setTableFill({ tableId, mapping });
      onClose();
    }}>
      <header>
        <h2 id={titleId}>Заполнение таблицы КП</h2>
        <Button type="button" variant="ghost" aria-label="Закрыть настройки" onClick={onClose}><X size={18} /></Button>
      </header>
      <div className="table-settings-body">
        <p>Настройки сохраняются в документе и применяются к позициям со склада и из Excel.</p>
        <label className="excel-field">Таблица документа
          <select value={tableId} disabled={!initial} onChange={event => {
            const next = targets.find(t => t.tableId === event.currentTarget.value);
            if (!next) return;
            setTableId(next.tableId);
            setMapping(mappingForTable(project, next));
          }}>
            {!initial && <option value="">Нет доступных таблиц</option>}
            {targets.map(t => <option key={t.tableId} value={t.tableId} disabled={!!t.unavailableReason}>
              {t.label}{t.unavailableReason && ' — ' + t.unavailableReason}
            </option>)}
          </select>
        </label>
        {target ? <ExcelColumnSettings columns={target.columns} mapping={mapping}
          onChange={(id, value) => setMapping(current => ({ ...current, [id]: value }))} />
          : <p>Добавьте таблицу на видимый разблокированный слой документа.</p>}
        {error && <p className="excel-field-error" role="alert">{error}</p>}
      </div>
      <footer>
        <Button type="button" variant="ghost" onClick={onClose}>Отмена</Button>
        <Button type="submit" className="apply-settings" disabled={!target || !!error}>Применить</Button>
      </footer>
    </form>
  </dialog>;
}

import type { ExcelFillRow } from '@/renderer/domain/excel/excelTableFill';
import { tableDestination } from '@/renderer/domain/excel/excelColumnMapping';
import { flushPendingEdits } from '@/renderer/domain/pendingEdits';
import { useEditorStore } from '@/renderer/store/useEditorStore';
import { measureExcelRows } from './measureExcelRows';

export async function insertCatalogRows(sessionId: number, rows: readonly ExcelFillRow[], dialog: HTMLDialogElement) {
  flushPendingEdits();
  await document.fonts.ready;
  if (!dialog.open || !dialog.isConnected) return;
  const state = useEditorStore.getState();
  if (state.sessionId !== sessionId) throw new Error('Документ изменился. Откройте выбор позиций заново.');
  const { target, mapping, error } = tableDestination(state.project);
  if (!target || error) throw new Error(error || 'Выберите таблицу документа.');
  const fitted = measureExcelRows(target.table, mapping, rows);
  state.setActiveLayer(target.layerId);
  useEditorStore.getState().insertExcelRows({
    sessionId, pageId: target.pageId, tableId: target.tableId, mapping, rows: fitted
  });
}

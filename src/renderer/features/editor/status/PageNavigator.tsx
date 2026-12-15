import { useMemo, useState } from 'react';
import { buildPaginatedPages } from '../canvas/pagination';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '@/renderer/store/useEditorStore';
import { flushPendingEdits } from '@/renderer/domain/pendingEdits';
import { ActionMenu } from '@/renderer/components/ui/ActionMenu';

export const PageNavigator = ({ onError, editable = true }: { onError: (message: string) => void; editable?: boolean }) => {
  const { project, activePageId } = useEditorStore(useShallow(state => ({ project: state.project, activePageId: state.activePageId })));
  const { pages } = project;
  const sheets = useMemo(() => buildPaginatedPages(project), [project]);
  const [selected, setSelected] = useState('');
  const index = Math.max(0, pages.findIndex(page => page.id === activePageId));
  const current = pages[index];
  const sheet = sheets.find(item => item.sourcePageId === current.id && item.id === selected);
  const run = (action: () => void): void => {
    try { flushPendingEdits(); action(); }
    catch (error) { onError(error instanceof Error ? error.message : 'Не удалось изменить страницу.'); }
  };
  const go = (id: string): void => run(() => {
    useEditorStore.getState().select({ type: 'none' });
    const target = sheets.find(item => item.id === id);
    if (!target) return;
    setSelected(id);
    useEditorStore.getState().setActivePage(target.sourcePageId);
    document.querySelector(`[data-sheet-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start', behavior: 'instant' });
  });
  return <nav className="page-navigator" aria-label="Страницы документа">
    <label>Страница <select aria-label="Текущая страница" value={sheet?.id ?? current.id} onChange={event => go(event.currentTarget.value)}>
      {sheets.map((page, i) => <option key={page.id} value={page.id}>{i + 1} из {sheets.length}{page.sheet && ' · ТТХ ' + page.sheet.specification.model}</option>)}
    </select></label>
    {editable && !sheet?.sheet ? <ActionMenu label="Действия со страницей" above iconOnly actions={[
      { label: 'Дублировать страницу', run: () => run(() => useEditorStore.getState().duplicatePage(current.id)) },
      { label: 'Выше', disabled: index === 0, run: () => run(() => useEditorStore.getState().movePage(index, index - 1)) },
      { label: 'Ниже', disabled: index === pages.length - 1, run: () => run(() => useEditorStore.getState().movePage(index, index + 1)) },
      { label: 'Удалить страницу', disabled: pages.length === 1, destructive: true, run: () => run(() => useEditorStore.getState().deletePage(current.id)) }
    ]} /> : null}
  </nav>;
};

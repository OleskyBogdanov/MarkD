import { EyeOff } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { registerPendingEdit } from '@/renderer/domain/pendingEdits';
import { useEditorStore } from '@/renderer/store/useEditorStore';
import { Toolbar, type ToolbarProps } from './Toolbar';
import './editor-header.css';

type HeaderProps = {
  title: string;
  toolbarProps: ToolbarProps;
  onShowProjects: () => void;
};

export const EditorHeader = ({ title, toolbarProps, onShowProjects }: HeaderProps) => {
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const titleDraftRef = useRef<string | null>(null);
  const composingTitle = useRef(false);
  const commitTitle = useCallback((): void => {
    const title = titleDraftRef.current;
    if (title === null) return;
    useEditorStore.getState().updateProjectTitle(title);
    titleDraftRef.current = null;
    setTitleDraft(null);
  }, []);
  useLayoutEffect(() => registerPendingEdit({ flush: commitTitle, isComposing: () => composingTitle.current }), [commitTitle]);

  return <header className="app-header">
    <div className="brand-lockup">
      <button type="button" className="brand-mark brand-home-button" aria-label="К проектам" title="К проектам" onClick={onShowProjects}>M</button>
      <h1 title={title} aria-label={title}>
        <input className="document-title-input" aria-label="Название документа" maxLength={120}
          value={titleDraft ?? title} spellCheck={false}
          onChange={(event) => { titleDraftRef.current = event.currentTarget.value; setTitleDraft(event.currentTarget.value); }}
          onBlur={() => { if (!composingTitle.current) commitTitle(); }}
          onCompositionStart={() => { composingTitle.current = true; }}
          onCompositionEnd={(event) => {
            composingTitle.current = false;
            titleDraftRef.current = event.currentTarget.value;
            setTitleDraft(event.currentTarget.value);
            if (document.activeElement !== event.currentTarget) commitTitle();
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              titleDraftRef.current = null;
              setTitleDraft(null);
              event.currentTarget.blur();
            }
            if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
          }} />
      </h1>
    </div>

    <Toolbar {...toolbarProps} />
  </header>;
};

export const PreviewHeader = ({ onTogglePreview }: { onTogglePreview: () => void }) => (
  <header className="preview-header" aria-label="Панель предпросмотра">
    <span>Предпросмотр документа</span>
    <div>
      <button type="button" className="exit-preview-button" aria-label="Вернуться к редактированию" title="Вернуться к редактированию" onClick={onTogglePreview}><EyeOff size={16} aria-hidden="true" /> Вернуться</button>
    </div>
  </header>
);

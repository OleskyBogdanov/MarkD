import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { mmToPx, type KpProject, type RenderMode } from '@/renderer/domain/model';
import { useEditorStore } from '@/renderer/store/useEditorStore';
import { EditorHeader, PreviewHeader } from './header/EditorHeader';
import type { ToolbarProps } from './header/Toolbar';
import { EditorSidebar } from './sidebar/EditorSidebar';
import { InspectorResizeHandle } from './sidebar/InspectorResizeHandle';
import { ElementToolbar } from './inspector/ElementToolbar';
import { EditorStatusBar } from './status/EditorStatusBar';
import { OperationToast } from './status/OperationToast';
import { ProjectCanvas } from './canvas/ProjectCanvas';
import type { OperationState } from './useDocumentSession';
import './editor-workspace.css';

type EditorWorkspaceProps = {
  project: KpProject;
  renderMode: RenderMode;
  zoom: number;
  inspectorWidth: number;
  operation: OperationState;
  toolbarProps: ToolbarProps;
  onInspectorWidthChange: (width: number) => void;
  onShowProjects: () => void;
  onTogglePreview: () => void;
  onZoomChange: (zoom: number) => void;
};

export const EditorWorkspace = ({
  project,
  renderMode,
  zoom,
  inspectorWidth,
  operation,
  toolbarProps,
  onInspectorWidthChange,
  onShowProjects,
  onTogglePreview,
  onZoomChange
}: EditorWorkspaceProps) => {
  const select = useEditorStore((state) => state.select);
  const isPreview = renderMode === 'preview';
  const [sidebarVisible, setSidebarVisible] = useState(() => window.innerWidth > 760);
  const shellRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const previousMode = useRef(renderMode);
  useEffect(() => {
    if (renderMode === 'preview' && previousMode.current === 'edit') canvasRef.current?.focus();
    if (renderMode === 'edit' && previousMode.current === 'preview') previewButton.current?.focus();
    previousMode.current = renderMode;
  }, [renderMode]);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 760px)');
    const onChange = (): void => setSidebarVisible(!query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || renderMode === 'print') return;
    let frame: number | undefined;
    let pendingZoom: number | undefined;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? shell.clientHeight : 1;
      const current = pendingZoom ?? useEditorStore.getState().zoom;
      pendingZoom = Math.max(0.25, Math.min(2, current * Math.exp(-event.deltaY * unit * 0.002)));
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (pendingZoom !== undefined) onZoomChange(pendingZoom);
        pendingZoom = undefined;
      });
    };
    shell.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      shell.removeEventListener('wheel', onWheel);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [onZoomChange, renderMode]);
  const fit = (whole: boolean): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const current = project.pages.find(page => page.id === useEditorStore.getState().activePageId) ?? project.pages[0];
    const width = (canvas.clientWidth - 80) / mmToPx(current.widthMm);
    const height = (canvas.clientHeight - 90) / mmToPx(current.heightMm);
    onZoomChange(Math.max(0.25, Math.min(2, whole ? Math.min(width, height) : width)));
  };

  const handleCanvasPointerDown = (event: PointerEvent<HTMLElement>): void => {
    const target = event.target;
    if (target instanceof Element && target.closest('.canvas-element')) return;
    select({ type: 'none' });
  };

  return (
    <div
      ref={shellRef}
      className={`app-shell mode-${renderMode} ${isPreview ? 'preview-mode' : ''} ${!sidebarVisible ? 'sidebar-hidden' : ''}`}
      style={{ '--inspector-width': `${inspectorWidth}px` } as CSSProperties}
    >
      {renderMode === 'edit' ? (
        <EditorHeader title={project.metadata.title} toolbarProps={toolbarProps} onShowProjects={onShowProjects} />
      ) : renderMode === 'preview' ? (
        <PreviewHeader onTogglePreview={onTogglePreview} />
      ) : null}

      {renderMode === 'edit' ? <ElementToolbar /> : null}
      <main className="app-main">
        <section
          ref={canvasRef}
          className="canvas-col"
          tabIndex={renderMode === 'print' ? undefined : 0}
          onKeyDown={isPreview ? event => {
            if (event.key === 'Escape' && event.target === event.currentTarget) onTogglePreview();
          } : undefined}
          aria-label="Рабочая область документа"
          onPointerDown={renderMode === 'edit' ? handleCanvasPointerDown : undefined}
        >
          <ProjectCanvas project={project} zoom={zoom} renderMode={renderMode} />
        </section>
        {renderMode === 'edit' && (
          <div className="structure-slot" id="editor-structure" inert={!sidebarVisible}>
            <InspectorResizeHandle width={inspectorWidth} onChange={onInspectorWidthChange} />
            <EditorSidebar />
          </div>
        )}
      </main>
      {renderMode !== 'print' ? <EditorStatusBar zoom={zoom} isPreview={isPreview} previewButton={previewButton} onZoomChange={onZoomChange} onFit={fit}
        onTogglePreview={onTogglePreview} sidebarVisible={sidebarVisible}
        onToggleStructure={() => setSidebarVisible(value => !value)} /> : null}
      {renderMode !== 'print' ? <OperationToast operation={operation} /> : null}
    </div>
  );
};

import { useEffect, useRef, useState } from 'react';
import { Eraser, RotateCcw } from 'lucide-react';
import type { KpAsset, KpImageElement } from '@/renderer/domain/model';
import { processBackground } from '@/renderer/domain/images/processBackground';
import { useEditorStore } from '@/renderer/store/useEditorStore';
import './image-background.css';

export function ImageBackgroundButton({ asset, element }: { asset: KpAsset; element: KpImageElement }) {
  const worker = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const restore = Boolean(element.originalAssetId);

  useEffect(() => () => { worker.current?.abort(); }, []);

  async function toggle() {
    if (worker.current) return;
    setError('');
    const { sessionId, setImageBackground } = useEditorStore.getState();
    if (restore) {
      setImageBackground(sessionId, element.id, asset.id);
      return;
    }
    const task = new AbortController();
    worker.current = task;
    setBusy(true);
    try {
      const cutout = await processBackground(asset, 'manual', task.signal);
      if (cutout) setImageBackground(sessionId, element.id, asset.id, cutout);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось изменить фото.');
    } finally {
      worker.current = null;
      setBusy(false);
    }
  }

  return <div className="image-background">
    <button className="button button-outline" type="button" disabled={busy} onClick={toggle}
      title={restore ? 'Показать оригинал изображения' : 'Убрать однотонный фон или шахматную сетку'}>
      {restore ? <RotateCcw size={15} aria-hidden="true" /> : <Eraser size={15} aria-hidden="true" />}
      {busy ? 'Обработка…' : restore ? 'Вернуть фон' : 'Скрыть фон'}
    </button>
    {error && <span role="alert">{error}</span>}
  </div>;
}

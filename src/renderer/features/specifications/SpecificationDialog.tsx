import { useEffect, useRef, useState } from 'react';
import { FileText, Minus, Plus, X } from 'lucide-react';
import type { Item } from '@/shared/warehouse';
import type { Specification } from '@/shared/projectSchema';
import { fetchSpecification } from './pdf';
import { SpecificationPage } from './SpecificationPage';

type Props = { item: Item; onReplace?: () => void; onClose: () => void };

export function SpecificationDialog({ item, onReplace, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [spec, setSpec] = useState<Specification>();
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(100);
  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    let active = true;
    node?.showModal();
    if (item.specification) void fetchSpecification(item).then(result => {
      if (active) setSpec(result);
    }).catch((cause: Error) => { if (active) setError(cause.message); });
    return () => {
      active = false;
      node?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [item]);

  return <dialog className="spec-dialog" ref={dialog} aria-labelledby="spec-title"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
    <header>
      <FileText size={20} aria-hidden="true" />
      <h2 id="spec-title">ТТХ · {item.details.model}</h2>
      {spec && <>
        <span>{spec.pageCount} стр.</span>
        <button aria-label="Уменьшить ТТХ" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}><Minus size={16} /></button>
        <span>{zoom}%</span>
        <button aria-label="Увеличить ТТХ" disabled={zoom >= 200} onClick={() => setZoom(zoom + 25)}><Plus size={16} /></button>
      </>}
      <button className="wh-close" aria-label="Закрыть ТТХ" onClick={onClose}><X size={18} /></button>
    </header>
    {error && <p role="alert">{error}</p>}
    {item.specification && <div className="spec-scroll" tabIndex={0} aria-label="Страницы PDF" role="region">
      {spec ? Array.from({ length: spec.pageCount }, (_, index) =>
        <div className="spec-paper" key={index} style={{ width: zoom + '%' }}>
          <SpecificationPage specification={spec} number={index + 1} />
        </div>) : !error && <p role="status">Загрузка ТТХ…</p>}
    </div>}
    {onReplace && <footer><button aria-haspopup="dialog" onClick={onReplace}>Заменить ТТХ</button></footer>}
  </dialog>;
}

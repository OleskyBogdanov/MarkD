import { useEffect, useRef, useState } from 'react';
import type { Specification } from '@/shared/projectSchema';
import { openPdf } from './pdf';
import './specification.css';

type Props = { specification: Specification; number: number };

export function SpecificationPage({ specification: { model, pdf }, number }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const label = 'ТТХ ' + model + ', страница ' + number;

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    let generation = 0;
    async function paint(target: HTMLDivElement, request: number) {
      const document = await openPdf(Uint8Array.from(atob(pdf), char => char.charCodeAt(0)));
      try {
        if (request !== generation) return;
        const page = await document.getPage(number);
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 2000 / Math.max(size.width, size.height) });
        const canvas = target.ownerDocument.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport }).promise;
        if (request === generation) target.replaceChildren(canvas);
      } finally { await document.loadingTask.destroy(); }
    }
    const observer = new IntersectionObserver(([entry]) => {
      const request = ++generation;
      if (!entry.isIntersecting) { node.replaceChildren(); return; }
      void paint(node, request).catch(() => { if (request === generation) setFailed(true); });
    }, { rootMargin: '600px' });
    observer.observe(node);
    return () => { generation++; observer.disconnect(); node.replaceChildren(); };
  }, [pdf, number]);

  return failed ? <p role="alert">Не удалось показать {label}</p>
    : <div className="spec-sheet" role="img" aria-label={label} ref={container} />;
}

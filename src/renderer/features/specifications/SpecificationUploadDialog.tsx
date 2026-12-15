import { useEffect, useRef, useState } from 'react';
import { FileCheck2, Upload, X } from 'lucide-react';
import type { Item } from '@/shared/warehouse';
import type { Save } from '../warehouse/forms/fields';
import { specificationPageCount } from './pdf';
import './specification.css';

type Props = { item: Item; save: Save; onClose: () => void };
type Attachment = { name: string; bytes: Uint8Array<ArrayBuffer>; pages: number };

export function SpecificationUploadDialog({ item, save, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<Attachment>();
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const { model } = item.details;
  const action = item.specification ? 'Заменить ТТХ' : 'Загрузить ТТХ';

  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    node?.showModal();
    return () => {
      node?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  async function attach(files: FileList | null) {
    if (!files?.length || reading || saving) return;
    const selected = files[0];
    setError('');
    setFile(undefined);
    if (files.length !== 1 || !/\.pdf$/i.test(selected.name) || !selected.size || selected.size > 12 * 1024 * 1024) {
      setError('Выберите один PDF размером до 12 МБ.');
      return;
    }
    setReading(true);
    try {
      const bytes = new Uint8Array(await selected.arrayBuffer());
      const pages = await specificationPageCount(bytes, model);
      setFile({ name: selected.name, bytes, pages });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось прочитать PDF.');
    } finally { setReading(false); }
  }

  async function submit() {
    if (!file || saving || reading) return;
    setSaving(true);
    setError('');
    const result = await save({ action: 'uploadSpecification', product: item.id, version: item.version, bytes: file.bytes });
    if (result.saved || result.signedOut) onClose();
    else {
      setError(result.error || 'Не удалось загрузить ТТХ. Попробуйте ещё раз.');
      setSaving(false);
    }
  }

  return <dialog className="spec-dialog spec-upload" ref={dialog} aria-labelledby="spec-upload-title"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!saving) onClose(); }}
    onDragOver={event => event.preventDefault()} onDrop={event => event.preventDefault()}>
    <header>
      <h2 id="spec-upload-title">{action} · {model}</h2>
      <button className="wh-close" aria-label="Закрыть окно загрузки" disabled={saving} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="spec-upload-body">
      <input ref={input} hidden type="file" accept=".pdf,application/pdf" aria-label="Файл ТТХ"
        disabled={reading || saving} onChange={event => {
          void attach(event.currentTarget.files);
          event.currentTarget.value = '';
        }} />
      <button type="button" className="spec-picker" data-dragging={dragging} disabled={reading || saving}
        aria-describedby="spec-file-help" onClick={() => input.current?.click()}
        onDragOver={event => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => { event.preventDefault(); setDragging(false); void attach(event.dataTransfer.files); }}>
        {file ? <FileCheck2 size={26} aria-hidden="true" /> : <Upload size={24} aria-hidden="true" />}
        <strong>{file ? 'Выбрать другой PDF' : 'Выбрать PDF'}</strong>
        <span>или перетащить файл сюда</span>
      </button>
      <div id="spec-file-help">PDF без пароля · до 12 МБ · до 50 страниц</div>
      <div className="spec-upload-status" role="status">
        {reading ? 'Проверяем PDF…' : saving ? 'Сохраняем ТТХ…' : file &&
          <><b>{file.name}</b> · {file.pages} стр.</>}
      </div>
      {error && <div role="alert">{error}</div>}
      {item.specification && <div>Новые ТТХ появятся в следующих КП. Уже сохранённые документы не изменятся.</div>}
    </div>
    <footer>
      <button disabled={saving} onClick={onClose}>Отмена</button>
      <button className="wh-primary" disabled={!file || reading || saving} onClick={() => void submit()}>{action}</button>
    </footer>
  </dialog>;
}

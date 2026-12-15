import type { Specification } from '@/shared/projectSchema';
import type { Item } from '@/shared/warehouse';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export async function openPdf(data: Uint8Array) {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
  GlobalWorkerOptions.workerPort ??= new Worker(workerUrl, { type: 'module' });
  const task = getDocument({ data, useWasm: false, stopAtErrors: true, maxImageSize: 40000000 });
  try {
    return await task.promise;
  } catch (error) {
    await task.destroy();
    throw error;
  }
}

export async function specificationPageCount(bytes: Uint8Array, model: string): Promise<number> {
  if (!bytes.length || bytes.length > 12 * 1024 * 1024) throw new Error('Выберите PDF до 12 МБ.');
  const document = await openPdf(bytes.slice()).catch(() => {
    throw new Error('Не удалось прочитать ТТХ ' + model + '. Проверьте PDF и защиту паролем.');
  });
  try {
    if (document.numPages > 50 || document.numPages < 1) throw new Error('Допустимо от 1 до 50 страниц ТТХ.');
    return document.numPages;
  } finally { await document.loadingTask.destroy(); }
}

export async function readSpecification(bytes: Uint8Array, model: string): Promise<Specification> {
  const pageCount = await specificationPageCount(bytes, model);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { model, pdf: btoa(binary), pageCount };
}

export async function fetchSpecification(item: Item): Promise<Specification> {
  if (!item.specification) throw new Error('Нет ТТХ для ' + item.details.model);
  const result = await window.desktop.warehouse({ action: 'specification', product: item.id, digest: item.specification });
  if (!result.pdf) throw new Error(result.error || 'Войдите на склад повторно.');
  return readSpecification(result.pdf, item.details.model);
}

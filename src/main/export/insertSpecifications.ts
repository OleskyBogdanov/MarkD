import { Worker } from 'node:worker_threads';
import type { KpProject } from '../../shared/projectSchema.js';
import { planInserts } from '../../shared/specifications.js';

export function insertSpecifications(pdf: Uint8Array, project: KpProject, sourceIds: string[], code?: string): Promise<Uint8Array> {
  const inserts = planInserts(project, sourceIds);
  if (!inserts.length && !code) return Promise.resolve(pdf);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pdfWorker.js', import.meta.url), {
      workerData: { pdf, inserts, code, count: sourceIds.length }, resourceLimits: { maxOldGenerationSizeMb: 384 }
    });
    const timer = setTimeout(() => {
      reject(new Error('Превышено время объединения ТТХ.'));
      void worker.terminate();
    }, 60000);
    worker.once('message', (bytes: Uint8Array) => resolve(bytes));
    worker.once('error', reject);
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('Не удалось добавить ТТХ в PDF.'));
    });
  });
}

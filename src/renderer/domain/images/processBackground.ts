import type { KpAsset } from '@/renderer/domain/model';
import BackgroundWorker from './background.worker?worker';

export type BackgroundRequest = { dataUrl: string; mode: 'auto' | 'manual' };
type BackgroundResult = { dataUrl: string | null } | { error: string };

export async function processBackground(asset: KpAsset, mode: BackgroundRequest['mode'],
  signal?: AbortSignal): Promise<KpAsset | undefined> {
  const worker = new BackgroundWorker();
  try {
    const dataUrl = await new Promise<string | null>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<BackgroundResult>) =>
        'error' in data ? reject(new Error(data.error)) : resolve(data.dataUrl);
      worker.onerror = () => reject(new Error('Не удалось обработать фото.'));
      signal?.addEventListener('abort', () => resolve(null), { once: true });
      worker.postMessage({ dataUrl: asset.dataUrl, mode } satisfies BackgroundRequest);
    });
    if (dataUrl) return { id: 'asset_' + crypto.randomUUID(), name: asset.name, mimeType: 'image/png', dataUrl };
  } finally {
    worker.terminate();
  }
}

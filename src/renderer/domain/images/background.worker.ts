import { removeCheckerboard } from './checkerboard';
import type { BackgroundRequest } from './processBackground';
import { MAX_IMAGE_BYTES, readFileAsDataUrl } from './imageFile';
import { removeSolidBackground } from './solidBackground';

async function cutout({ dataUrl, mode }: BackgroundRequest): Promise<string | null> {
  const comma = dataUrl.indexOf(',');
  const bytes = Uint8Array.from(atob(dataUrl.slice(comma + 1)), char => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes]));
  const { width, height } = bitmap;
  try {
    if (width * height > 40_000_000) throw new Error('Фото превышает 40 мегапикселей.');
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Обработка изображений недоступна.');
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, width, height);
    if (!removeCheckerboard(image.data, width, height)) {
      if (mode === 'auto') return null;
      removeSolidBackground(image.data, width, height);
    }
    context.putImageData(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    if (blob.size > MAX_IMAGE_BYTES) throw new Error('Результат превышает 12 МБ. Уменьшите фото.');
    return readFileAsDataUrl(blob);
  } finally { bitmap.close(); }
}

self.onmessage = async (event: MessageEvent<BackgroundRequest>) => {
  try {
    self.postMessage({ dataUrl: await cutout(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error && !(error instanceof DOMException)
      ? error.message : 'Не удалось обработать фото.' });
  }
};

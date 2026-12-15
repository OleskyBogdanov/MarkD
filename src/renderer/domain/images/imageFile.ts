export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const SUPPORTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export const readFileAsDataUrl = (file: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.addEventListener('load', () => {
    if (typeof reader.result === 'string') resolve(reader.result);
    else reject(new Error('Изображение не удалось прочитать'));
  }, { once: true });
  reader.addEventListener('error', () => reject(reader.error ?? new Error('Изображение не удалось прочитать')), { once: true });
  reader.readAsDataURL(file);
});

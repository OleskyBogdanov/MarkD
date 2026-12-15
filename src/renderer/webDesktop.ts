import { MAX_IMAGE_BYTES, readFileAsDataUrl, SUPPORTED_IMAGE_TYPES } from '@/renderer/domain/images/imageFile';
import type { DesktopApi, UpdateState } from '@/shared/ipc-channels';
import { createWarehouseClient } from '@/shared/warehouseClient';
import { maxAttachment } from '@/shared/warehouse';

function download(name: string, blob: Blob): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

const saveProject: DesktopApi['saveProject'] = async (snapshot, path) => {
  const name = path?.endsWith('.markd') ? path : 'КП.markd';
  download(name, new Blob([snapshot], { type: 'application/json' }));
  return name;
};

const chooseFile = (accept: string) => new Promise<File | undefined>(resolve => {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.oncancel = () => resolve(undefined);
  input.onchange = () => resolve(input.files?.[0]);
  input.click();
});

const importImage: DesktopApi['importImage'] = async () => {
  const file = await chooseFile('image/png,image/jpeg,image/webp');
  if (!file) return null;
  if (!SUPPORTED_IMAGE_TYPES.has(file.type) || file.type === 'image/gif' || file.size > MAX_IMAGE_BYTES) {
    throw new Error('Выберите PNG, JPEG или WebP до 12 МБ.');
  }
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  bitmap.close();
  if (width * height > 40_000_000) throw new Error('Фото превышает 40 мегапикселей.');
  return { id: 'asset_' + crypto.randomUUID(), name: file.name, mimeType: file.type,
    width, height, dataUrl: await readFileAsDataUrl(file) };
};

const openProject: DesktopApi['openProject'] = async () => {
  const file = await chooseFile('.markd');
  if (!file) return null;
  if (!/\.markd$/i.test(file.name) || file.size > maxAttachment) {
    throw new Error('Выберите файл .markd размером до 64 МБ.');
  }
  return { path: file.name, snapshot: await file.text() };
};

const desktopOnly = async (): Promise<never> => {
  throw new Error('Эта функция доступна в настольном MarkD.');
};
const noop = () => undefined;
const noSubscription = () => noop;
const updates = async (): Promise<UpdateState> => ({ status: 'disabled', currentVersion: 'web' });
const warnBeforeClose = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = true;
};

export const webDesktop: DesktopApi = {
  warehouse: createWarehouseClient(async (name, load) => {
    download(name, new Blob([await load()], { type: 'application/octet-stream' }));
    return { saved: true };
  }, true),
  openProject,
  saveProject,
  saveProjectAs: saveProject,
  saveTemplate: snapshot => saveProject(snapshot, 'Шаблон.markd'),
  confirmSave: async () => window.confirm('Закрыть КП без сохранения изменений?') ? 'discard' : 'cancel',
  setDirtyState(dirty) {
    if (dirty) window.addEventListener('beforeunload', warnBeforeClose);
    else window.removeEventListener('beforeunload', warnBeforeClose);
  },
  nativeEdit: command => { document.execCommand(command); },
  reportRendererError: payload => console.error(payload.message, payload.stack),
  importImage,
  importExcel: desktopOnly,
  exportPdf: desktopOnly,
  revealProject: desktopOnly,
  openRecentProject: desktopOnly,
  getRecentProjects: async () => [],
  readRecovery: async () => null,
  writeRecovery: async () => undefined,
  clearRecovery: async () => undefined,
  getUpdateState: updates,
  updateAction: updates,
  onShowUpdates: noSubscription,
  onUpdateState: noSubscription,
  onMenuCommand: noSubscription,
  onExternalProjectOpen: noSubscription,
  onCloseRequest: noSubscription,
  onCloseCancelled: noSubscription,
  acknowledgeClose: noop,
  respondToClose: noop
};

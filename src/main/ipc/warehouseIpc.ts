import { BrowserWindow, dialog, ipcMain, type WebContents } from 'electron';
import { writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { IPC_CHANNEL } from '../../shared/ipc-channels.js';
import { createWarehouseClient, type SaveAttachment } from '../../shared/warehouseClient.js';
import { assertRendererOrigin } from './ipcRegistry.js';

const clients = new WeakMap<WebContents, ReturnType<typeof createWarehouseClient>>();

const saveAttachment = (sender: WebContents): SaveAttachment => async (filename, load) => {
  const window = BrowserWindow.fromWebContents(sender);
  if (!window) return { error: 'Окно закрыто' };
  const extension = extname(filename).slice(1).toLowerCase();
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    title: 'Сохранить КП', defaultPath: filename,
    filters: [{ name: 'Коммерческое предложение', extensions: [extension] }]
  });
  if (canceled || !filePath) return {};
  if (extname(filePath).toLowerCase() !== '.' + extension) return { error: 'Сохраните исходное расширение файла' };
  await writeFile(filePath, await load());
  return { saved: true };
};

export function warehouseFor(sender: WebContents) {
  let client = clients.get(sender);
  if (!client) {
    client = createWarehouseClient(saveAttachment(sender));
    clients.set(sender, client);
  }
  return client;
}

export const registerWarehouseIpc = (): void => {
  ipcMain.handle(IPC_CHANNEL.WAREHOUSE, (event, input: unknown) => {
    assertRendererOrigin(event);
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Вызов только из главного фрейма');
    return warehouseFor(event.sender)(input);
  });
};

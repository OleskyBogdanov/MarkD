import { z } from 'zod';
import { offerCode, offerPage, offerSchema, type OfferLine } from './offers.js';
import { historySchema, isDirectWarehouse, maxAttachment, stockSchema, warehouseCommand, warehouseOrigin,
  type WarehouseCommand, type WarehouseResult } from './warehouse.js';

type Session = { server: string; token: string };
export type SaveAttachment = (filename: string, load: () => Promise<Uint8Array<ArrayBuffer>>) => Promise<WarehouseResult>;

class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const read = async (response: Response, max = 16 * 1024 * 1024): Promise<Uint8Array<ArrayBuffer>> => {
  const reader = response.body?.getReader();
  if (!reader) throw new RequestError('Нет данных от сервера', 502);
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new RequestError('Ответ склада превышает допустимый размер', 413);
    }
    chunks.push(value);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
};

const request = async ({ server, token }: Session, path: string, data?: object, requestId?: string): Promise<Response> => {
  const headers: Record<string, string> = server ? {} : { 'X-MarkD-Web': '1' };
  if (requestId) headers['Idempotency-Key'] = requestId;
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (data && !(data instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch(server + '/api/' + path, {
    method: data ? 'POST' : 'GET', headers, redirect: 'error', credentials: 'omit',
    body: data instanceof FormData ? data : JSON.stringify(data), signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    const message = await read(response, 8192).then(bytes => z.object({
      message: z.string().max(400)
    }).safeParse(JSON.parse(new TextDecoder().decode(bytes))).data?.message).catch(() => undefined);
    throw new RequestError(message ?? 'Ошибка склада (' + response.status + '). Проверьте ввод.', response.status);
  }
  return response;
};

const snapshot = async (session: Session) => {
  const bytes = await read(await request(session, 'stock'));
  return stockSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
};

// One session per Electron window or browser tab. The preview always uses the same-origin proxy.
export const createWarehouseClient = (saveAttachment: SaveAttachment, localPreview = false) => {
  let current: Session | undefined;

  async function loadStock(session: Session, saved = false): Promise<WarehouseResult> {
    try {
      const stock = await snapshot(session);
      return saved ? { stock, saved } : { stock };
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) {
        if (current === session) current = undefined;
        return { saved, signedOut: true, error: saved
          ? 'Изменения сохранены. Войдите в склад повторно.' : 'Сессия истекла. Войдите повторно.' };
      }
      return { saved, signedOut: false, error: saved
        ? 'Изменения сохранены. Обновите склад для получения новых остатков.'
        : 'Не удалось загрузить остатки. Проверьте соединение со складом.' };
    }
  }

  async function execute(command: WarehouseCommand): Promise<WarehouseResult> {
    if (command.action === 'login') {
      const direct = !localPreview && isDirectWarehouse(command.server);
      const url = new URL(direct ? warehouseOrigin : command.server);
      const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
      if ((!direct && url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
          url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
        return { error: 'Укажите HTTPS-адрес без пути. HTTP разрешён только локально и для ' + warehouseOrigin + '.' };
      }
      const session = { server: localPreview ? '' : url.origin, token: '' };
      const response = await request(session, 'login', { login: command.login, password: command.password });
      session.token = z.object({ token: z.string().min(32).max(256) })
        .parse(JSON.parse(new TextDecoder().decode(await read(response, 8192)))).token;
      current = session;
    }
    const session = current;
    if (!session) return { signedOut: true };
    switch (command.action) {
      case 'login':
      case 'stock':
        return loadStock(session);
      case 'offerHistory': {
        const { search, before } = command;
        const bytes = await read(await request(session, 'offers/history', { search, before }));
        return { offerPage: offerPage.parse(JSON.parse(new TextDecoder().decode(bytes))) };
      }
      case 'lookupOffer': {
        const bytes = await read(await request(session, 'offers/lookup', command.lookup));
        const offer = offerSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
        return { offer, stock: await snapshot(session) };
      }
      case 'downloadOffer':
        return saveAttachment(command.code + '.pdf', async () =>
          read(await request(session, 'offers/' + command.code + '/file'), maxAttachment));
      case 'reserveOffer':
        await request(session, 'offers/reserve', { client: command.client, lookup: command.lookup }, command.requestId);
        break;
      case 'history': {
        const { kind, search, before } = command;
        const bytes = await read(await request(session, 'history', { kind, search, before }));
        return { history: historySchema.parse(JSON.parse(new TextDecoder().decode(bytes))) };
      }
      case 'reportDiscount':
        await request(session, 'discount-alerts', { basisPoints: command.basisPoints }, command.requestId);
        return { saved: true };
      case 'readDiscount':
        await request(session, 'discount-alerts/' + command.id + '/read', {});
        break;
      case 'logout':
        current = undefined;
        await request(session, 'logout', {}).catch(() => undefined);
        return { signedOut: true };
      case 'specification': {
        const response = await request(session, 'specifications/' + command.product + '/' + command.digest);
        return { pdf: await read(response, 12 * 1024 * 1024) };
      }
      case 'uploadSpecification': {
        const form = new FormData();
        form.set('product', command.product);
        form.set('version', String(command.version));
        form.set('file', new Blob([new Uint8Array(command.bytes)], { type: 'application/pdf' }), command.product + '.pdf');
        await request(session, 'specifications', form);
        break;
      }
      case 'download': {
        const booking = (await snapshot(session)).bookings.find(b => b.id === command.id);
        if (!booking?.filename) return { error: 'Вложение недоступно' };
        return saveAttachment(booking.filename, async () =>
          read(await request(session, 'reservations/' + command.id + '/file'), maxAttachment));
      }
      case 'reserve': {
        const form = new FormData();
        if (command.lines.length === 1) {
          const [line] = command.lines;
          form.set('product', line.product);
          form.set('enclosed', String(line.enclosed));
          form.set('quantity', String(line.quantity));
        } else {
          form.set('lines', new Blob([JSON.stringify(command.lines)], { type: 'application/json' }), 'lines.json');
        }
        form.set('client', command.client);
        if (command.file) form.set('file', new Blob([new Uint8Array(command.file.bytes)]), command.file.name);
        await request(session, 'reservations', form, command.requestId);
        break;
      }
      case 'movements': {
        const { action, requestId, ...body } = command;
        await request(session, action, body, requestId);
        break;
      }
      case 'cancel':
        await request(session, 'reservations/' + command.id + '/cancel', {});
        break;
      default: {
        const { action, ...body } = command;
        await request(session, action, body);
      }
    }
    return loadStock(session, true);
  }

  // Only the main-process export handler can register a PDF. Keep one session across both requests.
  async function beginOffer(lines: OfferLine[]) {
    const session = current;
    if (!session) throw new Error('Войдите в склад и повторите экспорт КП.');
    const response = await request(session, 'offers/start', { lines }, crypto.randomUUID()).catch(error => {
      if (error instanceof RequestError) throw error;
      throw new Error('Не удалось получить номер КП. Проверьте подключение к складу.');
    });
    const code = z.object({ code: offerCode }).parse(JSON.parse(new TextDecoder().decode(await read(response, 1024)))).code;
    return {
      code,
      async finish(pdf: Uint8Array) {
        if (session !== current) throw new Error('Сотрудник сменился. Повторите экспорт КП.');
        const form = new FormData();
        form.set('code', code);
        form.set('file', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), code + '.pdf');
        // A lost response after commit can safely be retried with the same code and bytes.
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            await request(session, 'offers/finish', form);
            return;
          } catch (error) {
            if (error instanceof RequestError && error.status < 500) throw error;
            if (attempt || current !== session) {
              throw new Error('Нет подтверждения записи ' + code + '. Проверьте историю КП перед повторным экспортом.', { cause: error });
            }
          }
        }
      }
    };
  }

  const run = async (input: unknown): Promise<WarehouseResult> => {
    const parsed = warehouseCommand.safeParse(input);
    if (!parsed.success) return { error: 'Проверьте обязательные поля, количество и формат файла КП.' };
    const session = current;
    try {
      return await execute(parsed.data);
    } catch (error) {
      const status = error instanceof RequestError ? error.status : 0;
      if (status === 401 && current === session) current = undefined;
      const update = status === 409 && session && session === current ? await loadStock(session) : undefined;
      if (update?.signedOut) return update;
      return { signedOut: status === 401 || !current, stock: update?.stock, error: error instanceof RequestError ? error.message :
        'Не удалось получить ответ склада. Проверьте адрес и соединение. Обновите данные перед повтором.' };
    }
  };
  return Object.assign(run, { beginOffer });
};

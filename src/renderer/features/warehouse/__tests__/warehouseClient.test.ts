import { afterEach, describe, expect, it } from 'vitest';
import { createWarehouseClient } from '@/shared/warehouseClient';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const id = '070da870-8a66-4db4-bfcb-686a24c1cf17';
const user = { id, version: 7, login: 'test', name: 'Тест', enabled: true, admin: true };
const stock = { user, staff: [], items: [], bookings: [] };
const login = { action: 'login', server: 'https://warehouse.example', login: user.login, password: 'test' };
const client = () => createWarehouseClient(async () => ({}));
const expired = () => Response.json({ message: 'Сессия истекла' }, { status: 401 });
const loggedIn = () => Response.json({ token: 'x'.repeat(48) });

describe('Сессия склада', () => {
  it('при потере ответа повторяет только загрузку того же PDF под тем же номером', async () => {
    const run = client();
    const numbers: FormDataEntryValue[] = [];
    let starts = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith('/login')) return loggedIn();
      if (String(url).endsWith('/stock')) return Response.json(stock);
      if (String(url).endsWith('/offers/start')) {
        starts++;
        return Response.json({ code: 'KP-2026-001452' });
      }
      if (!(init?.body instanceof FormData)) throw new Error('Нет PDF');
      numbers.push(init.body.get('code')!);
      if (numbers.length === 1) throw new TypeError('network');
      return new Response();
    };
    const lines = [{ product: id, model: 'A', quantity: 1, base: 100, avr: null, price: 99, enclosed: true, discountBps: 100 }];
    await expect(run.beginOffer(lines)).rejects.toThrow('Войдите');
    await run(login);
    const offer = await run.beginOffer(lines);
    await offer.finish(new Uint8Array([1, 2, 3]));
    expect(starts).toBe(1);
    expect(numbers).toEqual([offer.code, offer.code]);
    await run(login);
    await expect(offer.finish(new Uint8Array([1]))).rejects.toThrow('сменился');
  });
  it.each(['185.149.146.87', 'http://185.149.146.87', 'http://185.149.146.87:80/'])(
    'подключается к складу по адресу %s без перенаправлений', async server => {
      const requests: string[] = [];
      globalThis.fetch = async (url, init) => {
        requests.push(String(url));
        expect(init?.redirect).toBe('error');
        return requests.length === 1 ? loggedIn() : Response.json(stock);
      };
      expect(await client()({ ...login, server })).toEqual({ stock });
      expect(requests).toEqual(['http://185.149.146.87/api/login', 'http://185.149.146.87/api/stock']);
    });

  it.each(['http://warehouse.example', 'http://185.149.146.88', 'http://185.149.146.87:18083',
    'http://185.149.146.87.example', 'http://185.149.146.87@other.example', 'http://user@185.149.146.87',
    'http://185.149.146.87/api', 'http://185.149.146.87?x', 'http://185.149.146.87#x'])(
    'не передаёт пароль по адресу %s', async server => {
      let sent = false;
      globalThis.fetch = async () => { sent = true; return expired(); };
      expect(await client()({ ...login, server })).toMatchObject({ error: expect.any(String) });
      expect(sent).toBe(false);
    });

  it('передаёт ключ операции при повторе брони и движении товара', async () => {
    const run = client();
    const keys: (string | null)[] = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith('/login')) return loggedIn();
      if (String(url).endsWith('/stock')) return Response.json(stock);
      keys.push(new Headers(init?.headers).get('Idempotency-Key'));
      if (keys.length === 1) throw new Error('Потерян ответ');
      return new Response();
    };
    await run(login);
    const reservation = { action: 'reserve', requestId: id, client: 'Тест',
      lines: [{ product: id, enclosed: true, quantity: 1 }] };
    expect(await run(reservation)).toMatchObject({ error: expect.any(String) });
    expect(await run(reservation)).toMatchObject({ saved: true });
    const requestId = crypto.randomUUID();
    expect(await run({ action: 'movements', requestId, product: id, enclosed: true, delta: 1, reservation: null }))
      .toMatchObject({ saved: true });
    expect(keys).toEqual([id, id, requestId]);
  });

  it('при конфликте передаёт исходную версию и загружает актуальные данные без перезаписи', async () => {
    const run = client();
    const updated = { ...stock, user: { ...user, version: 8 } };
    const replies = [loggedIn(), Response.json(stock),
      Response.json({ message: 'Запись уже изменена' }, { status: 409 }), Response.json(updated)];
    let sent;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith('/staff')) sent = JSON.parse(String(init?.body));
      return replies.shift()!;
    };
    await run(login);
    expect(await run({ ...user, action: 'staff', password: '' }))
      .toMatchObject({ stock: updated, error: 'Запись уже изменена' });
    expect(sent).toMatchObject({ version: 7 });
    expect(replies).toHaveLength(0);
  });

  it('запоздалый ответ от прежнего сеанса не сбрасывает новый вход', async () => {
    const run = client();
    let release!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    const replies = [loggedIn(), Response.json(stock), pending, new Response(), loggedIn(), Response.json(stock), Response.json(stock)];
    globalThis.fetch = async () => replies.shift()!;
    expect(await run(login)).toEqual({ stock });
    const oldRequest = run({ action: 'stock' });
    await run({ action: 'logout' });
    expect(await run(login)).toEqual({ stock });
    release(expired());
    await oldRequest;
    expect(await run({ action: 'stock' })).toEqual({ stock });
  });

  it('завершает сеанс, если после сохранения сервер отозвал доступ', async () => {
    const run = client();
    const replies = [loggedIn(), Response.json(stock), new Response(), expired()];
    globalThis.fetch = async () => replies.shift()!;
    await run(login);
    expect(await run({ ...user, action: 'staff', password: 'updated-password' }))
      .toMatchObject({ saved: true, signedOut: true });
    expect(await run({ action: 'stock' })).toEqual({ signedOut: true });
  });

  it('сохраняет сеанс и сообщает о записи при временном сбое обновления', async () => {
    const run = client();
    const replies = [loggedIn(), Response.json(stock), new Response(), new Response(null, { status: 503 }), Response.json(stock)];
    globalThis.fetch = async () => replies.shift()!;
    await run(login);
    expect(await run({ action: 'cancel', id })).toMatchObject({ saved: true, error: expect.any(String) });
    expect(await run({ action: 'stock' })).toEqual({ stock });
  });
});

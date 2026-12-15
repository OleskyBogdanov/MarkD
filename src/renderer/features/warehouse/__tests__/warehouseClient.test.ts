import { afterEach, describe, expect, it } from 'vitest';
import { createWarehouseClient } from '@/shared/warehouseClient';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const id = '070da870-8a66-4db4-bfcb-686a24c1cf17';
const user = { id, login: 'test', name: 'Тест', enabled: true, admin: true };
const stock = { user, staff: [], items: [], bookings: [] };
const login = { action: 'login', server: 'https://warehouse.example', login: user.login, password: 'test' };
const client = () => createWarehouseClient(async () => ({}));
const expired = () => Response.json({ message: 'Сессия истекла' }, { status: 401 });
const loggedIn = () => Response.json({ token: 'x'.repeat(48) });

describe('Сессия склада', () => {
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

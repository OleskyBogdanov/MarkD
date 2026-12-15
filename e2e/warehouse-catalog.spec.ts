import { PDFDocument } from 'pdf-lib';
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

test.skip(process.env['MARKD_WEB_TEST'] !== '1', 'Нужен npm run dev:web');

test('Склад · выбор исполнения по фильтру и пересмотр КП после обновления прайса', async ({ page }) => {
  const item = (model: string) => ({
    id: randomUUID(), version: 7, archived: false, openStock: 3, enclosedStock: 1,
    details: { model, engineBrand: 'Ricardo', engineModel: 'ZH4100D', openPriceKopecks: 30000000,
      enclosedPriceKopecks: 51589900, avrPriceKopecks: 4500000, avrRating: '100А' }
  });
  const a = item('AD-20-R');
  const b = item('AD-21-R');
  const stock = {
    user: { id: randomUUID(), version: 7, login: 'test', name: 'Тест', enabled: true, admin: false },
    items: [a, b], bookings: [], staff: []
  };
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/login') return route.fulfill({ json: { token: 'x'.repeat(48) } });
    if (path === '/api/stock') return route.fulfill({ json: stock });
    return route.abort();
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('http://127.0.0.1:4173/');
  await button('Новый проект').click();
  await button('Склад').click();
  await page.getByLabel('Логин', { exact: true }).fill('test');
  await page.getByLabel('Пароль', { exact: true }).fill('test');
  await button('Войти').click();
  const search = page.getByRole('searchbox', { name: 'Поиск по складу' });
  await search.fill('открытая до 400 000');
  const select = page.getByLabel('Выбрать AD-20-R', { exact: true });
  await select.check();
  await expect(page.getByLabel('Исполнение AD-20-R')).toHaveValue('open');
  const row = page.getByRole('row').filter({ has: select });
  await expect(row.getByRole('cell').nth(6)).toHaveText('3');
  await page.getByLabel('Исполнение AD-20-R').selectOption('enclosed');
  await expect(row.getByRole('cell').nth(6)).toHaveText('1');
  await page.getByLabel('Исполнение AD-20-R').selectOption('open');
  await search.clear();
  await page.getByLabel('Выбрать AD-21-R', { exact: true }).check();
  await page.getByLabel('Количество AD-21-R').fill('2');
  const add = button('Добавить в КП');
  await expect(add).toBeEnabled();

  a.details.openPriceKopecks += 100;
  await button('Обновить').click();
  await expect(page.getByRole('alert')).toContainText('AD-20-R');
  await expect(add).toBeDisabled();
  await select.uncheck();
  await select.check();
  await expect(add).toBeEnabled();
  stock.items = [b];
  await button('Обновить').click();
  await expect(add).toBeDisabled();
  await button('Убрать изменённые позиции').click();
  await expect(page.getByLabel('Количество AD-21-R')).toHaveValue('2');
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByRole('textbox', { name: 'Ячейка таблицы 1', exact: true }).nth(1)).toHaveValue(/AD-21-R/);
});

test('ТТХ · загрузка и замена в отдельном окне с повтором после ошибки', async ({ page }) => {
  const product = (model: string, specification: string | null) => ({
    id: randomUUID(), version: 7, archived: false, openStock: 1, enclosedStock: 0, specification,
    details: { model, engineBrand: 'Ricardo', engineModel: 'ZH4102D', openPriceKopecks: 30000000,
      enclosedPriceKopecks: null, avrPriceKopecks: null, avrRating: '' }
  });
  const a = product('AD-20-R', 'a'.repeat(64));
  const b = product('AD-24-R', null);
  const stock = {
    user: { id: randomUUID(), version: 7, login: 'test', name: 'Тест', enabled: true, admin: true },
    items: [a, b], bookings: [], staff: []
  };
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.addPage();
  const buffer = Buffer.from(await pdf.save());
  let submissions = 0;
  await page.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/api/login') return route.fulfill({ json: { token: 'x'.repeat(48) } });
    if (path === '/api/stock') return route.fulfill({ json: stock });
    if (path === '/api/specifications' && req.method() === 'POST') {
      const body = req.postDataBuffer();
      expect(body?.includes(a.id)).toBe(true);
      expect(body?.includes('name="version"\r\n\r\n7\r\n')).toBe(true);
      expect(body?.includes(buffer)).toBe(true);
      if (++submissions === 1) return route.fulfill({ status: 503, json: { message: 'Хранилище недоступно' } });
      a.specification = 'b'.repeat(64);
      return route.fulfill({ json: { digest: a.specification } });
    }
    if (path === '/api/specifications/' + a.id + '/' + 'b'.repeat(64)) {
      return route.fulfill({ body: buffer, contentType: 'application/pdf' });
    }
    return route.abort();
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('http://127.0.0.1:4173/');
  await button('Новый проект').click();
  await button('Склад').click();
  await page.getByLabel('Логин', { exact: true }).fill('test');
  await page.getByLabel('Пароль', { exact: true }).fill('test');
  await button('Войти').click();
  await button('Администрирование').click();
  await button('Загрузить ТТХ AD-24-R').click();
  await expect(page.getByRole('dialog', { name: 'Загрузить ТТХ · AD-24-R' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button('Загрузить ТТХ AD-24-R')).toBeFocused();
  const replace = button('Заменить ТТХ AD-20-R');
  await replace.click();
  const form = page.getByRole('dialog', { name: 'Заменить ТТХ · AD-20-R' });
  await expect(form).toBeVisible();
  const submit = button('Заменить ТТХ');
  await expect(submit).toBeDisabled();
  const select = async () => {
    const chooser = page.waitForEvent('filechooser');
    await form.getByRole('button', { name: /^Выбрать PDF/ }).click();
    await (await chooser).setFiles({ name: 'new.pdf', mimeType: 'application/pdf', buffer });
    await expect(form.getByRole('status')).toContainText('new.pdf · 2 стр.');
  };
  await select();
  await button('Отмена').click();
  await expect(replace).toBeFocused();
  expect(submissions).toBe(0);
  await replace.click();
  await select();
  await submit.click();
  await expect(form.getByRole('alert')).toHaveText('Хранилище недоступно');
  await submit.click();
  await expect(form).not.toBeVisible();
  await expect(page.getByText('ТТХ сохранены')).toBeVisible();
  expect(submissions).toBe(2);
  await button('Просмотреть ТТХ AD-20-R').click();
  await expect(page.getByRole('dialog', { name: 'ТТХ · AD-20-R' }).getByText('2 стр.')).toBeVisible();
});

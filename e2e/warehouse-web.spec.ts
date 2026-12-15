import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

test.use({ trace: 'off', screenshot: 'off' });
test.skip(process.env['MARKD_WEB_TEST'] !== '1', 'Нужны локальный демосклад и npm run dev:web');

async function openCatalog(page: Page) {
  const config = parseEnv(readFileSync('warehouse/.env', 'utf8'));
  const password = config['DEMO_PASSWORD'];
  if (!password) throw new Error('В warehouse/.env отсутствует DEMO_PASSWORD');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('http://127.0.0.1:4173/');
  await button('Новый проект').click();
  await button('Склад').click();
  await expect(page.getByText('Веб-тест')).toBeVisible();
  await expect(page.getByLabel('Адрес сервера')).toHaveCount(0);
  await page.getByLabel('Логин', { exact: true }).fill('manager1');
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await button('Войти').click();
  const table = page.getByRole('table', { name: 'Остатки генераторов' });
  await expect(table).toBeVisible();
  return { button, table };
}

test('Веб-режим · повторное открытие склада без мерцания формы входа', async ({ page }) => {
  const { button, table } = await openCatalog(page);
  await button('Закрыть').click();
  const response = Promise.withResolvers<void>();
  await page.route('**/api/stock', async route => {
    await response.promise;
    await route.continue();
  }, { times: 1 });
  const request = page.waitForRequest('**/api/stock');
  await button('Склад').click();
  await request;
  try {
    await expect(page.getByText('Загрузка склада…', { exact: true })).toBeVisible();
    await expect(page.getByText('Вход на склад', { exact: true })).toHaveCount(0);
  } finally {
    response.resolve();
  }
  await expect(table).toBeVisible();

  await button('Закрыть').click();
  await page.route('**/api/stock', route => route.fulfill({ status: 503 }), { times: 1 });
  await button('Склад').click();
  await expect(button('Повторить загрузку')).toBeVisible();
  await expect(page.getByText('Вход на склад', { exact: true })).toHaveCount(0);
  await button('Повторить загрузку').click();
  await expect(table).toBeVisible();

  await button('Закрыть').click();
  await page.route('**/api/stock', route => route.fulfill({ status: 401 }), { times: 1 });
  await button('Склад').click();
  await expect(button('Войти')).toBeVisible();
  await expect(page.getByText('Сессия истекла. Войдите повторно.')).toBeVisible();
});

test('Веб-режим · бронь, скачивание, возврат остатков и вставка в КП', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const { button, table } = await openCatalog(page);
  const select = page.getByRole('checkbox', { name: 'Выбрать AD-20-R', exact: true });
  const row = page.getByRole('row').filter({ has: select });
  const reserve = row.getByRole('button', { name: 'Забронировать' });
  await expect(reserve).toBeEnabled();
  for (const name of ['Исполнение', 'Цена']) {
    await expect(table.getByRole('columnheader', { name, exact: true })).toBeVisible();
  }
  const first = table.getByRole('row').nth(1);
  const bulkAdd = page.getByRole('button', { name: /Добавить в КП/ });
  await expect(bulkAdd).toBeDisabled();
  const firstChoice = first.getByRole('checkbox', { name: /Выбрать/ });
  await firstChoice.check();
  await expect(bulkAdd).toBeEnabled();
  await first.hover();
  await page.mouse.wheel(0, 800);
  await expect(first).not.toBeInViewport();
  await expect(bulkAdd).toBeInViewport();
  await firstChoice.uncheck();
  const search = page.getByRole('searchbox', { name: 'Поиск по складу' });
  await search.scrollIntoViewIfNeeded();
  const searchTop = (await search.boundingBox())?.y;
  await search.fill('ricardo кожух 515 899 ₽');
  await expect.poll(async () => (await search.boundingBox())?.y).toBe(searchTop);
  await expect(table.getByRole('row')).toHaveCount(2);
  await select.check();
  const quantity = page.getByLabel('Количество AD-20-R', { exact: true });
  await expect(quantity).toHaveValue('1');
  await quantity.fill('0');
  await expect(bulkAdd).toBeDisabled();
  await quantity.fill('2');
  await search.fill('Cummins до 2 000 000');
  await expect(row).toHaveCount(0);
  await expect(bulkAdd).toBeEnabled();
  await search.fill('AD-20-R');
  await expect(quantity).toHaveValue('2');
  await button('Настроить таблицу').click();
  await expect(page.getByRole('dialog', { name: 'Заполнение таблицы КП' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button('Настроить таблицу')).toBeFocused();
  await button('Сбросить').click();
  await expect(select).not.toBeChecked();
  const initial = await row.getByRole('cell').allTextContents();
  await reserve.click();
  const pending = row.getByRole('button', { name: 'Забронировано', exact: true });
  const start = page.getByRole('group', { name: 'Оформление брони' }).getByRole('button', { name: 'Забронировать' });
  const modal = page.getByRole('dialog', { name: 'Бронирование · AD-20-R' });
  await expect(pending).toHaveAttribute('aria-pressed', 'true');
  await expect(modal).toHaveCount(0);
  await expect(start).toBeInViewport();
  await expect(select).not.toBeChecked();
  await pending.click();
  await expect(start).toHaveCount(0);
  await select.check();
  await reserve.click();
  await search.fill('AD-24-R');
  await expect(start).toBeEnabled();
  await start.click();
  await expect(modal).toBeVisible();
  await expect(modal.getByText('Свободно 1 шт.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(start).toBeFocused();
  await search.fill('AD-20-R');
  await expect(select).toBeChecked();
  await select.uncheck();
  await button('Снять отметку для брони').click();
  await expect(row.getByRole('cell')).toHaveText(initial);
  await reserve.click();
  await search.fill('AD-24-R');
  const second = page.getByRole('row').filter({ hasText: 'AD-24-R' });
  await second.getByRole('button', { name: 'Забронировать' }).click();
  await search.fill('');
  await expect(table.getByRole('button', { name: 'Забронировано', exact: true })).toHaveCount(2);
  await second.getByRole('button', { name: 'Забронировано' }).click();
  await expect(pending).toHaveAttribute('aria-pressed', 'true');
  await second.getByRole('button', { name: 'Забронировать' }).click();
  await start.click();
  const batch = page.getByRole('dialog', { name: /Бронирование генераторов/ });
  await expect(batch).toBeVisible();
  const otherQty = batch.getByRole('group', { name: 'AD-24-R' }).getByLabel('Количество');
  const confirm = batch.getByRole('button', { name: 'Забронировать', exact: true });
  await otherQty.fill('4');
  await expect(confirm).toBeDisabled();
  await otherQty.fill('2');
  await expect(batch.getByRole('status')).toContainText('Всего генераторов · 3');
  await batch.getByRole('button', { name: 'Убрать AD-20-R' }).click();
  await expect(page.getByRole('dialog', { name: 'Бронирование · AD-24-R' })).toBeVisible();
  await page.keyboard.press('Escape');
  await reserve.click();
  await start.click();
  await expect(otherQty).toHaveValue('2');
  const client = 'Веб-тест ' + Date.now();
  await page.getByLabel('Клиент').fill(client);
  const buffer = Buffer.from('%PDF-1.7\n%%EOF');
  await page.getByLabel(/Файл КП/).setInputFiles({ name: 'offer.pdf', mimeType: 'application/pdf', buffer });
  await confirm.click();
  const booking = page.getByRole('row').filter({ hasText: client });
  await expect(booking.first()).toBeVisible();
  try {
    await expect(booking).toHaveCount(2);
    await expect(booking.filter({ hasText: 'AD-24-R' })).toContainText('2 из 2');
    await expect(booking.filter({ hasText: 'AD-20-R' })).toContainText('1 из 1');
    const download = page.waitForEvent('download', { timeout: 5000 });
    await booking.filter({ hasText: 'AD-20-R' }).getByRole('button', { name: 'Скачать pdf' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('offer.pdf');
    expect(readFileSync(await file.path())).toEqual(buffer);
    await button('Каталог').click();
    await expect(reserve).toBeDisabled();
    await expect(start).toHaveCount(0);
  } finally {
    await button('Брони').click();
    for (let count = await booking.count(); count > 0; count--) {
      await booking.first().getByRole('button', { name: 'Снять бронь' }).click();
      await button('Подтвердить снятие').click();
      await expect(booking).toHaveCount(count - 1);
    }
  }
  await button('Каталог').click();
  await expect(row.getByRole('cell')).toHaveText(initial);
  await select.check();
  await page.getByLabel('Количество AD-20-R', { exact: true }).fill('5');
  await expect(page.getByText(/не хватает 4 шт/)).toBeVisible();
  await search.fill('AD-24-R');
  await page.getByRole('checkbox', { name: 'Выбрать AD-24-R', exact: true }).check();
  await expect(page.getByText(/Выбрано моделей/)).toContainText('6 шт.');
  await bulkAdd.click();
  await expect(page.getByRole('textbox', { name: 'Ячейка таблицы 1', exact: true }).nth(1)).toHaveValue(/AD-20-R/);
  await expect(page.getByRole('textbox', { name: 'Ячейка таблицы 2', exact: true }).nth(1)).toHaveValue('5');
  await expect(page.getByRole('textbox', { name: 'Ячейка таблицы 1', exact: true }).nth(2)).toHaveValue(/AD-24-R/);
  await button('Склад').click();
  await expect(row.getByRole('cell')).toHaveText(initial);
  await button('Выйти').click();
  await expect(button('Войти')).toBeVisible();
  expect(errors).toEqual([]);
});

test('ТТХ · просмотр и повторная вставка после ошибки хранилища', async ({ page }) => {
  test.skip(process.env['MARKD_SPEC_TEST'] !== '1', 'Требуются загруженные ТТХ');
  const { button } = await openCatalog(page);
  await button('Просмотреть ТТХ AD-100-C').click();
  const dialog = page.getByRole('dialog', { name: 'ТТХ · AD-100-C' });
  await expect(dialog.getByRole('img', { name: /страница 1/ }).locator('canvas')).toBeVisible();
  await button('Увеличить ТТХ').click();
  await expect(dialog.getByText('125%')).toBeVisible();
  await button('Закрыть ТТХ').click();
  await page.getByLabel('Выбрать AD-100-R', { exact: true }).check();
  await page.getByLabel('Выбрать AD-100-C', { exact: true }).check();
  await page.route('**/api/specifications/**', route => route.fulfill({ status: 503 }), { times: 1 });
  await button('Добавить в КП').click();
  await expect(page.getByRole('alert')).toContainText('503');
  await button('Добавить в КП').click();
  const sheets = page.getByTestId('editor-page');
  await expect(sheets).toHaveCount(7);
  await expect(sheets.nth(1).getByRole('img')).toHaveAccessibleName('ТТХ AD-100-C, страница 1');
  await expect(sheets.nth(4).getByRole('img')).toHaveAccessibleName('ТТХ AD-100-R, страница 1');
});

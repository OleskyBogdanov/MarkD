import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

test.use({ trace: 'off', screenshot: 'off' });
test.skip(process.env['MARKD_WEB_TEST'] !== '1', 'Нужны локальный демосклад и npm run dev:web');

async function openCatalog(page: Page, admin = false) {
  const config = parseEnv(readFileSync('warehouse/.env', 'utf8'));
  const password = admin ? config['DEMO_ADMIN_PASSWORD'] ?? config['ADMIN_PASSWORD'] : config['DEMO_PASSWORD'];
  if (!password) throw new Error('В warehouse/.env отсутствует пароль демостенда');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('http://127.0.0.1:4173/');
  await button('Новый проект').click();
  await button('Склад').click();
  await expect(page.getByText('Веб-тест')).toBeVisible();
  await expect(page.getByLabel('Адрес сервера')).toHaveCount(0);
  await page.getByLabel('Логин', { exact: true }).fill(admin ? 'admin' : 'manager1');
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await button('Войти').click();
  const table = page.getByRole('table', { name: 'Остатки генераторов' });
  await expect(table).toBeVisible();
  return { button, table };
}

test('Склад · личная история КП сохраняет вкладку и поиск при обновлении', async ({ page }) => {
  const { button } = await openCatalog(page);
  await button('История КП').click();
  await expect(page.getByText('Только мои КП')).toBeVisible();
  const search = page.getByLabel('Поиск по истории КП');
  await search.fill('KP-0000-000000');
  await expect(page.getByText('Ничего не найдено')).toBeVisible();
  await button('Обновить').click();
  await expect(button('История КП')).toHaveAttribute('aria-pressed', 'true');
  await expect(search).toHaveValue('KP-0000-000000');
  await search.clear();
  await expect(page.getByText('Загрузка КП…')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Склад · АВР, скидка, уведомление администратору и цена в КП', async ({ page, context }) => {
  const { button } = await openCatalog(page);
  const adminPage = await context.newPage();
  const admin = await openCatalog(adminPage, true);
  const adminReports: string[] = [];
  adminPage.on('request', request => {
    if (request.url().endsWith('/discount-alerts')) adminReports.push(request.url());
  });
  const adminDiscount = adminPage.getByLabel('Скидка в КП, %');
  await adminDiscount.fill('9');
  await adminDiscount.press('Tab');
  await expect(adminPage.getByText(/Максимальная скидка/)).toBeVisible();
  await adminDiscount.fill('0');
  const discount = page.getByLabel('Скидка в КП, %');
  await expect(discount).toHaveValue('0');
  const checkbox = page.getByLabel('Выбрать AD-20-R', { exact: true });
  const row = page.getByRole('row').filter({ has: checkbox });
  await checkbox.check();
  await page.getByLabel('Количество AD-20-R', { exact: true }).fill('2');
  await page.getByLabel('С АВР AD-20-R').check();
  await expect(row.getByText('515 899 ₽', { exact: true })).toBeVisible();
  await expect(row.getByText('АВР +45 000 ₽/шт.')).toBeVisible();
  await expect(row.getByText('Итого × 2 · 1 121 798 ₽')).toBeVisible();
  const report = page.waitForResponse('**/api/discount-alerts');
  await discount.fill('6,25');
  await discount.press('Tab');
  await expect(button('Добавить в КП')).toBeDisabled();
  await expect(page.getByText(/Максимальная скидка/)).toBeVisible();
  expect((await report).ok()).toBe(true);
  await admin.button('Обновить').click();
  const notice = adminPage.getByRole('status').filter({ hasText: '6,25%' });
  await expect(notice).toContainText('Анна Смирнова');
  expect(adminReports).toEqual([]);
  await admin.button('Прочитано').click();
  await expect(notice).toHaveCount(0);
  await admin.button('Выйти').click();
  await discount.fill('5');
  await expect(row.getByText('Скидка −28 044,95 ₽/шт.')).toBeVisible();
  await expect(row.getByText('Итого × 2 · 1 065 708,10 ₽')).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('discount.png') });
  await button('История').click();
  await expect(page.getByRole('table', { name: 'История операций' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('history.png') });
  if (await button('Следующая страница').isEnabled()) {
    await button('Следующая страница').click();
    await expect(page.getByText('Стр. 2')).toBeVisible();
    await expect(page.getByRole('table', { name: 'История операций' })).toBeVisible();
  }
  await page.getByLabel('Тип операции').selectOption('receipt');
  await page.getByLabel('Поиск по истории').fill('AD-20-R');
  const receipts = page.getByRole('table', { name: 'История операций' }).getByRole('row').filter({
    has: page.getByRole('rowheader')
  });
  await expect(receipts.first()).toBeVisible();
  for (const receipt of await receipts.all()) {
    await expect(receipt.getByRole('rowheader')).toContainText('AD-20-R');
    await expect(receipt.getByRole('cell').nth(1)).toHaveText('Пополнение');
  }
  await button('Каталог').click();
  await expect(discount).toHaveValue('5');
  await button('Добавить в КП').click();
  await expect(page.getByRole('textbox', { name: 'Ячейка таблицы 1', exact: true }).nth(1)).toHaveValue(/с АВР/);
  await expect(page.getByRole('textbox', { name: 'Ячейка таблицы 3', exact: true }).nth(1)).toHaveValue(/532\s854,05/);
  await expect(page.getByRole('textbox', { name: 'Ячейка таблицы 2', exact: true }).nth(1)).toHaveValue('2');
});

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
  const free = Number(initial[6]);
  expect(free).toBeGreaterThan(0);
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
  await expect(modal.getByText('Свободно ' + free + ' шт.')).toBeVisible();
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
    await expect(row.getByRole('cell').nth(6)).toHaveText(String(free - 1));
    await expect(reserve).toBeEnabled({ enabled: free > 1 });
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
  await page.getByLabel('Количество AD-20-R', { exact: true }).fill(String(free + 4));
  await expect(page.getByText(/не хватает 4 шт/)).toBeVisible();
  await search.fill('AD-24-R');
  await page.getByRole('checkbox', { name: 'Выбрать AD-24-R', exact: true }).check();
  await expect(page.getByText(/Выбрано моделей/)).toContainText((free + 5) + ' шт.');
  await bulkAdd.click();
  await expect(page.getByRole('textbox', { name: 'Ячейка таблицы 1', exact: true }).nth(1)).toHaveValue(/AD-20-R/);
  await expect(page.getByRole('textbox', { name: 'Ячейка таблицы 2', exact: true }).nth(1)).toHaveValue(String(free + 4));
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

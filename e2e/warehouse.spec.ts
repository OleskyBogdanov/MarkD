import { PDFDocument } from 'pdf-lib';
import { expect, test } from '@playwright/test';
import { _electron as electron } from 'playwright';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

test.use({ trace: 'off', screenshot: 'off' });

test('Склад · вход, файл, бронь, вставка с предупреждением и отмена', async () => {
  test.skip(process.env['MARKD_WAREHOUSE_TEST'] !== '1', 'Требуется запущенный демосклад');
  const directory = mkdtempSync(join(tmpdir(), 'markd-warehouse-'));
  const config = parseEnv(readFileSync('warehouse/.env', 'utf8'));
  const password = config['DEMO_PASSWORD'];
  if (!password) throw new Error('В warehouse/.env отсутствует DEMO_PASSWORD');
  const adminPassword = config['DEMO_ADMIN_PASSWORD'] ?? config['ADMIN_PASSWORD'];
  if (!adminPassword) throw new Error('В warehouse/.env отсутствует ADMIN_PASSWORD');
  const app = await electron.launch({
    args: ['.'], env: { ...process.env, NODE_ENV: 'production', MARKD_USER_DATA_DIR: directory, MARKD_E2E_HEADLESS: '1' }
  });
  const errors: string[] = [];
  try {
    const file = join(directory, 'offer.pdf');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, file);
    const page = await app.firstWindow();
    page.on('pageerror', e => errors.push(e.message));
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const signIn = async (login: string, password: string) => {
      await page.getByLabel('Логин', { exact: true }).fill(login);
      await page.getByLabel('Пароль', { exact: true }).fill(password);
      await button('Войти').click();
      await expect(page.getByRole('table', { name: 'Остатки генераторов' })).toBeVisible();
    };
    await button('Новый проект').click();
    await button('Склад').click();
    await signIn('manager1', password);
    await expect(button('Администрирование')).toHaveCount(0);
    await page.getByRole('searchbox').fill('AD-20-R');
    const row = page.getByRole('row').filter({ hasText: 'AD-20-R' });
    await expect(row.getByRole('cell').last()).toContainText('Забронировать');
    await page.screenshot({ path: test.info().outputPath('catalog.png'), scale: 'css' });
    await row.getByRole('button', { name: 'Забронировать' }).click();
    await expect(row.getByRole('button', { name: 'Забронировано' })).toBeVisible();
    await expect(page.getByLabel('Клиент')).toHaveCount(0);
    const start = page.getByRole('group', { name: 'Оформление брони' }).getByRole('button', { name: 'Забронировать' });
    await start.click();
    const modal = page.getByRole('dialog', { name: 'Бронирование · AD-20-R' });
    await expect(modal).toBeVisible();
    await button('Закрыть окно брони').click();
    await expect(start).toBeFocused();
    await start.click();
    const client = 'Тест ' + Date.now();
    await page.getByLabel('Клиент').fill(client);
    const pdf = Buffer.from('%PDF-1.7\n%%EOF');
    await page.getByLabel(/Файл КП/).setInputFiles({ name: 'offer.pdf', mimeType: 'application/pdf', buffer: pdf });
    await modal.getByRole('button', { name: 'Забронировать', exact: true }).click();
    const booking = page.getByRole('row').filter({ hasText: client });
    await expect(booking).toBeVisible();
    await booking.getByRole('button', { name: 'Скачать pdf' }).click();
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Файл сохранён');
    expect(readFileSync(file)).toEqual(pdf);
    await booking.getByRole('button', { name: 'Снять бронь' }).click();
    await button('Подтвердить снятие').click();
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Изменения сохранены');
    await expect(booking).toHaveCount(0);
    await button('Каталог').click();
    const specifications = process.env['MARKD_SPEC_TEST'] === '1';
    if (specifications) {
      const preview = button('Просмотреть ТТХ AD-20-R');
      await preview.click();
      const dialog = page.getByRole('dialog', { name: 'ТТХ · AD-20-R' });
      await expect(dialog.getByRole('img', { name: /страница 1/ }).locator('canvas')).toBeVisible();
      await page.screenshot({ path: test.info().outputPath('spec.png'), scale: 'css' });
      await page.keyboard.press('Escape');
      await expect(preview).toBeFocused();
      await page.getByRole('searchbox').fill('');
      await page.getByLabel('Выбрать AD-24-R', { exact: true }).check();
    }
    await page.getByRole('checkbox', { name: 'Выбрать AD-20-R', exact: true }).check();
    await page.getByLabel('Количество AD-20-R', { exact: true }).fill('5');
    await expect(page.getByText(/не хватает 4 шт/)).toBeVisible();
    await button('Добавить в КП').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const names = page.getByRole('textbox', { name: 'Ячейка таблицы 1', exact: true });
    await expect(names.nth(1)).toHaveValue(/AD-20-R/);
    if (specifications) {
      await expect(names.nth(2)).toHaveValue(/AD-24-R/);
      const sheets = page.getByTestId('editor-page');
      await expect(sheets).toHaveCount(7);
      await expect(sheets.nth(1).getByRole('img')).toHaveAccessibleName('ТТХ AD-20-R, страница 1');
      await expect(sheets.nth(6).getByRole('img')).toHaveAccessibleName('ТТХ AD-24-R, страница 3');
      await button('PDF').click();
      await expect(page.getByText(/PDF готов:/)).toBeVisible({ timeout: 15000 });
      expect((await PDFDocument.load(readFileSync(file))).getPageCount()).toBe(7);
      await test.info().attach('offer', { path: file, contentType: 'application/pdf' });
    }
    await button('Отменить').click();
    await expect(page.getByTestId('editor-page')).toHaveCount(1);
    await expect(names).toHaveCount(1);
    await button('Склад').click();
    await button('Выйти').click();
    await signIn('admin', adminPassword);
    await button('Администрирование').click();
    await expect(button('Новая модель')).toBeVisible();
    if (specifications) {
      await button('Просмотреть ТТХ AD-20-R').click();
      await button('Заменить ТТХ').click();
      const upload = button('Заменить ТТХ');
      await expect(page.getByRole('dialog', { name: 'Заменить ТТХ · AD-20-R' })).toBeVisible();
      await expect(upload).toBeDisabled();
      await page.getByLabel('Файл ТТХ').setInputFiles({
        name: 'invalid.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF')
      });
      await expect(page.getByText(/Не удалось прочитать ТТХ/)).toBeVisible();
      await expect(upload).toBeDisabled();
      await button('Отмена').click();
      await expect(button('Заменить ТТХ AD-20-R')).toBeVisible();
    }
    await button('Сотрудники').click();
    await expect(page.getByRole('cell', { name: 'manager1' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button('Склад')).toBeFocused();
    expect(errors).toEqual([]);
  } finally {
    await app.evaluate(({ app: nativeApp }) => nativeApp.exit(0));
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

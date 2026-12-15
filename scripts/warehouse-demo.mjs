import process from 'node:process';
import { URL } from 'node:url';
import console from 'node:console';
import { mkdir, writeFile } from 'node:fs/promises';
import { importExcelCatalog } from '../dist/main/main/import/excelCatalogService.js';

if (!process.argv[2]) throw new Error('Укажите путь к прайсу ДГУ от 29.10.2026');
const catalog = await importExcelCatalog(process.argv[2]);
const sheet = catalog.sheets.find(item => item.name === 'Прайс для дилеров');
if (!sheet || sheet.products.length !== 29 || sheet.products.some(item => item.issues.length)) {
  throw new Error('Проверьте лист «Прайс для дилеров» и данные 29 моделей');
}
const rows = sheet.products.map(product => {
  const { openStock, enclosedStock, ...data } = product;
  const details = { ...data, id: null, archived: false };
  if (details.model === 'AD-20-R' && details.engineModel === 'ZH4100D') details.engineModel = 'ZH4102D';
  delete details.sourceRow;
  delete details.issues;
  return { details, openStock: openStock ?? 0, enclosedStock: enclosedStock ?? 0 };
});
if (new Set(rows.map(row => row.details.model)).size !== 29 ||
    rows.reduce((total, row) => total + row.openStock + row.enclosedStock, 0) !== 70 ||
    rows.find(row => row.details.model === 'AD-20-R')?.enclosedStock !== 3) {
  throw new Error('Остатки не соответствуют контрольному прайсу');
}
const folder = new URL('../warehouse/demo/', import.meta.url);
await mkdir(folder, { recursive: true, mode: 0o700 });
await writeFile(new URL('catalog.json', folder), JSON.stringify(rows));
console.log('Подготовлены 29 моделей, 70 ДГУ. Для загрузки запустите профиль demo.');

import process from 'node:process';
import console from 'node:console';
import { Buffer, Blob } from 'node:buffer';
const { fetch, FormData } = globalThis;
// Local demo import. Files without a verified match stay in the private archive.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseEnv } from 'node:util';

const folder = process.argv[2];
if (!folder) throw new Error('Укажите папку с подкаталогами марок C, I, R и W');
const server = 'http://127.0.0.1:18083/api/';
const config = parseEnv(readFileSync('warehouse/.env', 'utf8'));
const password = process.env['MARKD_ADMIN_PASSWORD'] || config['DEMO_ADMIN_PASSWORD'] || config['ADMIN_PASSWORD'];
let token;
async function request(path, body) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  if (typeof body === 'string') headers['Content-Type'] = 'application/json';
  const response = await fetch(server + path, { method: body ? 'POST' : 'GET', headers, body, redirect: 'error' });
  if (!response.ok) throw new Error(path + ' ' + response.status + ' ' + (await response.text()).slice(0, 250));
  return response;
}
token = (await (await request('login', JSON.stringify({ login: 'admin', password }))).json()).token;
try {
  const { items } = await (await request('stock')).json();
  const files = [];
  for (const relative of readdirSync(folder, { recursive: true }).sort()) {
    const match = /^([CIRW])\/(AD-(\d+).*\.pdf)$/i.exec(relative);
    if (!match) continue;
    const [, brand, filename, power] = match;
    const model = 'AD-' + power + '-' + brand;
    const product = items.find(item => item.details.model === model);
    const path = join(folder, relative);
    const content = execFileSync('pdftotext', ['-layout', path, '-'], { encoding: 'utf8' }).toUpperCase();
    const engine = product?.details.engineModel;
    // Approved exception for this specific revision of the AD-64-C datasheet.
    const approved = model === 'AD-64-C' && engine === '4BTA3.9-G11' &&
      createHash('sha256').update(readFileSync(path)).digest('hex') === '8167553235e97ccb703574986cb4c49fbace0ee60a87534bf3b9c8e8accadcce';
    const verified = approved || engine && content.split(/[^A-Z0-9.-]+/).some(word => word.replace(/\.$/, '') === engine.toUpperCase());
    const date = execFileSync('pdfinfo', ['-isodates', path], { encoding: 'utf8' }).match(/CreationDate:\s*(\S+)/)?.[1];
    files.push({ path, model, filename, product: verified ? product : undefined, date: date ?? '' });
  }
  const matched = new Set();
  for (const file of files.sort((a, b) => b.date.localeCompare(a.date))) {
    const bytes = readFileSync(file.path);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const product = matched.has(file.model) ? undefined : file.product;
    if (product) matched.add(file.model);
    if (product?.specification && product.specification !== hash) {
      throw new Error(file.model + ' уже имеет другую версию ТТХ. Замените вручную.');
    }
    const form = new FormData();
    form.set('file', new Blob([bytes], { type: 'application/pdf' }), file.filename);
    if (product) {
      form.set('product', product.id);
      form.set('version', String(product.version));
    }
    const { digest } = await (await request('specifications', form)).json();
    if (digest !== hash) throw new Error('Ошибка контрольной суммы ' + file.model);
    if (product) {
      const pdf = await request('specifications/' + product.id + '/' + digest);
      if (!bytes.equals(Buffer.from(await pdf.arrayBuffer()))) throw new Error('Ошибка чтения ' + file.model);
    } else console.log('Архив', file.model, file.filename);
  }
  console.log('PDF', files.length, 'привязано и проверено', matched.size, 'из', items.length);
} finally {
  await request('logout', '{}');
}

// Run via load.sh. Only the disposable TLS server and synthetic fixtures are supported.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

const { fetch, FormData, Blob, AbortSignal } = globalThis;
const [, , address, seconds] = process.argv;
assert.match(address, /^127\.0\.0\.1:[0-9]+$/);
const duration = Number(seconds);
assert(Number.isInteger(duration) && duration >= 10 && duration <= 1800);
const url = 'https://' + address + '/api/';
const password = process.env['ADMIN_PASSWORD'];
const pool = (count, job) => Promise.all(Array.from({ length: count }, (_, i) => job(i)));
let samples;
const failures = [];

async function request(path, token, body, key, allowed = [200]) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (key) headers['Idempotency-Key'] = key;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const start = performance.now();
  const response = await fetch(url + path, { method: body ? 'POST' : 'GET', headers, body,
    redirect: 'error', signal: AbortSignal.timeout(15000) });
  const bytes = Buffer.from(await response.arrayBuffer());
  samples?.push({ ms: performance.now() - start, status: response.status });
  if (!allowed.includes(response.status)) {
    throw new Error(path.split('/')[0] + ' HTTP ' + response.status);
  }
  return { status: response.status, bytes, json: () => JSON.parse(bytes.toString()) };
}

async function phase(name, clients, work) {
  samples = [];
  const start = performance.now();
  await pool(clients, work);
  const elapsed = (performance.now() - start) / 1000;
  const counts = {};
  for (const { status } of samples) counts[status] = (counts[status] ?? 0) + 1;
  const times = samples.filter(s => s.status === 200).map(s => s.ms).sort((a, b) => a - b);
  const pct = p => Math.round(times[Math.ceil(p * times.length) - 1]);
  console.log(JSON.stringify({ name, clients, seconds: +elapsed.toFixed(2), counts,
    rps: +(samples.length / elapsed).toFixed(1), p50: pct(.5), p95: pct(.95), p99: pct(.99), max: pct(1) }));
  if (!times.length || pct(.99) > 2000) failures.push(name);
  samples = undefined;
  return counts;
}

const login = async login => (await request('login', null, { login, password })).json().token;
const admin = await login('admin');
const stock = async (token = admin) => (await request('stock', token)).json();
assert.equal((await stock()).items.length, 0);
const employees = [];
for (let i = 0; i < 12; i++) {
  const name = 'load-' + i;
  await request('staff', admin, { login: name, name, password, admin: false, enabled: true });
  employees.push(await login(name));
}
const move = (id, delta, key = randomUUID(), reservation = null) =>
  request('movements', admin, { product: id, enclosed: true, delta, reservation }, key);
const reserve = (token, product, client, key, allowed) => {
  const data = new FormData();
  for (const [field, value] of Object.entries({ product, client, enclosed: 'true', quantity: '1' })) data.set(field, value);
  return request('reservations', token, data, key, allowed);
};
await pool(4, async worker => {
  for (let i = worker; i < 100; i += 4) {
    await request('products', admin, { model: 'Load-' + i, engineBrand: 'Demo', engineModel: 'Model',
      nominalPowerKw: '20', nominalPowerKva: '', standbyPowerKw: '', alternatorModel: '', openDimensionsMm: '',
      enclosedDimensionsMm: '', openWeightKg: '', enclosedWeightKg: '', avrRating: '', enclosedPriceKopecks: 100,
      archived: false });
  }
});
const { items } = await stock();
assert.equal(items.length, 100);
const [hot, last, batch, sheet] = items.map(i => i.id);
await move(last, 10);
await move(batch, 500);
const file = new FormData();
const pdf = Buffer.alloc(1024 * 1024);
pdf.write('%PDF-1.7');
file.set('file', new Blob([pdf], { type: 'application/pdf' }), 'fixture.pdf');
file.set('product', sheet);
file.set('version', '0');
const { digest } = (await request('specifications', admin, file)).json();
const employee = i => employees[i % employees.length];
await phase('warmup', 4, async i => {
  for (let n = 0; n < 25; n++) await stock(employee(i));
});
for (const clients of [1, 8, 32, 64, 128]) {
  await phase('read', clients, async i => {
    const until = performance.now() + 5000;
    do { assert.equal((await stock(employee(i))).items.length, 100); } while (performance.now() < until);
  });
}
await phase('hot-write', 32, async () => {
  for (let n = 0; n < 30; n++) await move(hot, 1);
});
const key = randomUUID();
await phase('replay', 32, () => move(hot, 1, key));
const race = await phase('last-units', 64, i => reserve(employee(i), last, 'Last', randomUUID(), [200, 409]));
assert.deepEqual(race, { 200: 10, 409: 54 });
await phase('book', 16, async i => {
  for (let n = 0; n < 10; n++) await reserve(employee(i), batch, 'Batch', randomUUID());
});
const bookings = (await stock()).bookings.filter(b => b.product === batch);
assert.equal(bookings.length, 160);
await phase('ship-cancel', 16, async i => {
  for (let j = i; j < bookings.length; j += 16) {
    if (j % 2) await move(batch, -1, randomUUID(), bookings[j].id);
    else await request('reservations/' + bookings[j].id + '/cancel', admin, {});
  }
});
const grouped = new FormData();
grouped.set('client', 'Group');
const lines = [batch, hot].map(product => ({ product, enclosed: true, quantity: 1 }));
grouped.set('lines', new Blob([JSON.stringify(lines)], { type: 'application/json' }), 'lines.json');
grouped.set('file', new Blob([pdf], { type: 'application/pdf' }), 'offer.pdf');
const groupKey = randomUUID();
await phase('group-replay', 2, () => request('reservations', employee(0), grouped, groupKey));
const group = (await stock()).bookings.filter(b => b.client === 'Group');
assert.equal(group.length, 2);
for (const b of group) {
  assert((await request('reservations/' + b.id + '/file', employee(0))).bytes.equals(pdf));
  await request('reservations/' + b.id + '/cancel', employee(0), {});
}
await phase('files', 2, async i => {
  for (let n = 0; n < 16; n++) {
    const response = await request('specifications/' + sheet + '/' + digest, employee(i));
    assert(response.bytes.equals(pdf));
  }
});
await phase('login-burst', 12, i => login('load-' + i));
let receipts = 961;
for (let offset = 0; offset < duration; offset += 30) {
  const until = performance.now() + Math.min(duration - offset, 30) * 1000;
  await phase('mixed-' + offset, 16, async i => {
    let n = i;
    while (performance.now() < until) {
      if (++n % 5 === 0) {
        await move(hot, 1);
        receipts++;
      } else await stock(employee(i));
      await sleep(100);
    }
  });
}
await phase('recovery', 8, async i => {
  for (let n = 0; n < 100; n++) await stock(employee(i));
});
await request('ready', null, null, null, [204]);
const final = await stock();
const quantity = id => final.items.find(i => i.id === id).enclosedStock;
assert.equal(quantity(hot), receipts);
assert.equal(quantity(last), 10);
assert.equal(quantity(batch), 420);
assert.equal(final.bookings.length, 10);
assert(final.bookings.every(b => b.product === last && b.remaining === 1));
console.log(JSON.stringify({ receipts, active: final.bookings.length, failures }));
assert.deepEqual(failures, []);

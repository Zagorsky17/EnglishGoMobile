// Очередь должна подтвердить предыдущий пакет до следующего пакета и экспорта.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/js/database.js'), 'utf8');

function profile() {
  let resolve, reject;
  const first = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  const calls = [];
  const EG = {
    bus: { emit: name => calls.push(name) },
    mobile: { call: op => {
      calls.push(op);
      return calls.length === 1 ? first : Promise.resolve(true);
    } }
  };
  vm.runInNewContext(source, { window: { EG } });
  return { db: EG.db, calls, resolve, reject };
}

(async function () {
  for (const fail of [true, false]) {
    const p = profile();
    const a = p.db.put('settings', { level: 'A2' });
    await new Promise(setImmediate);
    const b = p.db.put('meta', { key: 'totalXp', value: 10 });
    const copy = p.db.saveBackup();
    const results = Promise.allSettled([a,b,copy]);
    await new Promise(setImmediate);
    assert.deepEqual(p.calls, ['batch']);
    if (fail) p.reject(Error('Нет места')); else p.resolve();
    assert.ok((await results).every(r => r.status === (fail ? 'rejected' : 'fulfilled')));
    assert.deepEqual(p.calls, fail ? ['batch','db-error'] : ['batch','batch','save']);
  }
  console.log('Очередь сохранения и остановка при ошибке — OK');
})();

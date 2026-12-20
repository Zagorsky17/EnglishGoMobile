// Очередь должна подтвердить предыдущий пакет до следующего пакета и экспорта.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function profile() {
  const calls = [];
  const sent = [];
  const EG = { bus: { emit: name => calls.push(name) } };
  const channel = {
    postMessage(text) {
      const cmd = JSON.parse(text.slice(1));
      sent.push(cmd);
      calls.push(cmd.op);
      if (cmd.id !== 1) channel.onmessage({ data: cmd.id + '=true' });
    }
  };
  const context = vm.createContext({ window: { EG, EnglishGo:channel } });
  for (const name of ['mobile','database'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/src/main/assets/js/' + name + '.js'), 'utf8'), context);
  return { db: EG.db, calls, sent, answer: fail => channel.onmessage({data: fail ? '1!Нет места' : '1=true'}) };
}

const timeout = setTimeout(() => { throw Error('Нет подтверждения записи'); }, 5000);
(async function () {
  for (const fail of [true, false]) {
    const p = profile();
    const a = p.db.put('settings', { level: 'A2' });
    await new Promise(setImmediate);
    const row = { key: 'totalXp', value: 10 };
    const b = p.db.put('meta', row);
    const copy = p.db.saveBackup();
    const results = Promise.allSettled([a,b,copy]);
    await new Promise(setImmediate);
    assert.deepEqual(p.calls, ['batch']);
    row.value = 20;
    p.answer(fail);
    assert.ok((await results).every(r => r.status === (fail ? 'rejected' : 'fulfilled')));
    if (!fail) assert.equal(p.sent[1].changes[0][2].value, 10);
    assert.deepEqual(p.calls, fail ? ['batch','db-error'] : ['batch','batch','save']);
  }
  console.log('Очередь сохранения и остановка при ошибке — OK');
})().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => clearTimeout(timeout));

// Проверяем протокол с Android без доступа к микрофону.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../app/src/main/assets/js/recognition.js'), 'utf8');
const calls = [];
let result;
const EG = { mobile: { async call(op, options) { calls.push([op, options?.install]); return result; } } };
vm.runInNewContext(source, { window: { EG } });
(async () => {
  const voice = EG.recognition;
  result = { install: true };
  await assert.rejects(voice.start(), e => e.install === true);
  assert.deepEqual(calls, [['recognize', undefined]]);
  result = true;
  assert.equal(await voice.install(), true);
  assert.deepEqual(calls[1], ['recognize', true]);
  result = ['Hello', 'Hi'];
  assert.equal(await voice.start(), result);
  await voice.stop();
  await voice.cancel();
  assert.deepEqual(calls.slice(-2).map(([op]) => op), ['stopRecognition', 'cancelRecognition']);
  console.log('Распознавание Android — OK');
})().catch(err => { console.error(err); process.exitCode = 1; });

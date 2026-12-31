/* Выполните в открытой вкладке браузерного EnglishGo 1.0.0, 1.1.0, 1.1.1, 1.2.0, 1.3.0, 1.4.0, 1.4.1, 1.4.2, 1.4.3, 1.4.4, 1.4.5 или 1.5.0, когда занятие завершено. */
(async function () {
  'use strict';
  if (!window.EG?.db?.persistent || !EG.instance.active || EG.db.SCHEMA_VERSION !== 3)
    throw Error('Откройте активную вкладку EnglishGo 1.0.0, 1.1.0, 1.1.1, 1.2.0, 1.3.0, 1.4.0, 1.4.1, 1.4.2, 1.4.3, 1.4.4, 1.4.5 или 1.5.0 с доступом к IndexedDB.');
  const result = await EG.db.exportAll();
  const catalog = await indexedDB.databases();
  async function copy(dbName, mapping) {
    if (!catalog.some(d => d.name === dbName)) {
      for (const key of Object.values(mapping)) result.stores[key] = [];
      return;
    }
    const db = await new Promise((ok, fail) => {
      const req = indexedDB.open(dbName);
      req.onupgradeneeded = () => req.transaction.abort();
      req.onsuccess = () => ok(req.result);
      req.onerror = req.onblocked = () => fail(Error('Не удалось открыть ' + dbName));
    });
    try {
      const tx = db.transaction(Object.keys(mapping),'readonly');
      await Promise.all(Object.entries(mapping).map(([name,target]) => new Promise((ok,fail) => {
        const req = tx.objectStore(name).getAll();
        req.onsuccess = () => { result.stores[target] = req.result; ok(); };
        req.onerror = () => fail(req.error);
      })));
    } finally { db.close(); }
  }
  await copy('englishgo-grammar', { grammarProgress:'grammar' });
  await copy('englishgo-gtoday', { items:'gtItems', days:'gtDays' });
  await copy('englishgo-iverbs', { items:'ivItems', days:'ivDays' });
  result.schemaVersion = 4;
  result.settings.onlineVoices = false;
  const a = document.createElement('a');
  a.download = 'EnglishGo-browser.json';
  a.href = URL.createObjectURL(new Blob([JSON.stringify(result)],{type:'application/json'}));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
})();

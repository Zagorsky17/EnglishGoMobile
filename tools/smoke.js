// Запуск через tools/webview.mjs на эмуляторе с отдельным тестовым профилем.
(async function () {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const go = async route => { EG.router.go(route); await wait(300); };
  document.querySelector('.modal .primary')?.click();
  await wait(300);
  const routes = EG.router.ROUTES.filter(r => r.nav).map(r => r.path).concat([
    'lesson/' + EG.data.lessons[0].id, 'dialogue/' + EG.data.dialogues[0].id,
    'story/' + EG.data.stories[0].id, 'text/' + EG.data.texts[0].id,
    'convo/' + EG.data.convos[0].id, 'session/today', 'chat/jake',
    ...Object.keys(EG.games.byId).map(k => 'game/' + k), 'vocab/play/mix', 'vocab/all', 'vocab/level/A1', 'vocab/all/A1', 'vocab/unit/A1/1', 'vocab/all/A1/1',
    'grammar/mix', 'gtoday/start', 'iverbs/start', 'talk/' + EG.data.scenarios[0].id,
    'lesson/' + EG.data.lessons[0].id + '/start'
  ]);
  const errors = [];
  const log = e => errors.push(String(e.message || e.reason));
  const call = EG.mobile.call;
  window.addEventListener('error', log);
  window.addEventListener('unhandledrejection', log);
  try {
    for (const route of routes) {
      await go(route);
      const view = document.querySelector('#view');
      // Экраны с чтением из базы могут отрисоваться позже первого кадра.
      for (let i = 0; i < 15 && !view.innerText.trim(); i++) await wait(100);
      const content = view.innerText;
      if (route === 'vocab/level/A1' && !view.querySelector('.vocab-plan a.primary[href="#/vocab/all/A1"]'))
        errors.push('Нет кнопки для всех слов A1');
      if (route === 'vocab/all/A1' && !view.querySelector('.player-top a[href="#/vocab/level/A1"]'))
        errors.push('Нет возврата на уровень A1');
      if (content.length < 8 || /Что-то пошло не так|не найден|не удалось сохранить/i.test(content))
        errors.push(route + ' — ' + content.slice(0, 120));
      if (document.documentElement.scrollWidth > innerWidth + 1) errors.push(route + ' — ширина');
    }

    await go('home');
    for (const item of document.querySelectorAll('.nav-item, .bn-item')) {
      if (item.clientWidth && (item.scrollHeight > item.clientHeight + 1 || item.scrollWidth > item.clientWidth + 1))
        errors.push('Подпись не помещается — ' + item.innerText);
    }
    // Воспроизводим отсутствие голосов и сбой TTS, не меняя настройки устройства.
    let voices = [];
    EG.mobile.call = (op, args) => {
      if (op === 'voices') return Promise.resolve({ engines:[], voices, online:false });
      if (op === 'speak') return Promise.reject(Error('Тест ошибки синтезатора'));
      return call(op, args);
    };
    await EG.ui.loadVoices();
    await go('vocab');
    if (![...document.querySelectorAll('a[href="#/settings"]')].some(a => a.innerText.includes('На слух')))
      errors.push('Нет перехода к настройкам голоса');
    await go('vocab/play/listen');
    const hasText = () => document.querySelector('.word-prompt') && !document.querySelector('.listen-btn');
    if (!hasText()) errors.push('Нет текстового задания без синтезатора');
    voices = [{ name:'test', localService:true }];
    await EG.ui.loadVoices();
    await go('home');
    EG.router.go('vocab/play/listen');
    await wait(130);
    if (!document.querySelector('.listen-btn')) errors.push('Нет кнопки озвучки. Проверьте настройку звука.');
    await wait(550);
    if (!hasText()) errors.push('Нет задания после сбоя синтезатора');
  } finally {
    EG.mobile.call = call;
    await EG.ui.loadVoices();
    await go('home');
    window.removeEventListener('error', log);
    window.removeEventListener('unhandledrejection', log);
  }
  if (errors.length) throw Error(errors.join('\n'));
  return { screens:routes.length, width:innerWidth, height:innerHeight, audioFallback:true };
})();

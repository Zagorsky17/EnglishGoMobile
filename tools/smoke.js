// Запуск через tools/webview.mjs на эмуляторе с отдельным тестовым профилем.
(async function () {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const go = async route => {
    EG.router.go(route);
    await wait(300);
    // Дождаться очереди SQLite перед следующей сменой экрана на медленном эмуляторе.
    await EG.db.getAll('settings');
  };
  document.querySelector('.modal .primary')?.click();
  await wait(300);
  const routes = EG.router.ROUTES.filter(r => r.nav).map(r => r.path).concat([
    'lesson/' + EG.data.lessons[0].id, 'dialogue/' + EG.data.dialogues[0].id,
    'story/' + EG.data.stories[0].id, 'text/' + EG.data.texts[0].id,
    'convo/' + EG.data.convos[0].id, 'session/today', 'chat/jake',
    ...Object.keys(EG.games.byId).map(k => 'game/' + k), 'vocab/play/mix', 'vocab/play/type', 'vocab/all', 'vocab/level/A1', 'vocab/all/A1', 'vocab/unit/A1/1', 'vocab/all/A1/1',
    'vocab/size', 'dialogues/practice', 'talk/s-pet-riddle', 'grammar/questions', 'speaking/A1/quick', 'speaking/A1/echo/s-coffee', 'speaking/A1/dialog/s-coffee',
    'speaking/IT/dialog/s-it-bug', 'it/words', 'it/words/s-it-bug', 'talk/s-it-bug',
    'grammar/mix', 'grammar/tense-test', 'gtoday/start', 'iverbs/start', 'talk/' + EG.data.scenarios[0].id,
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
      if (route.startsWith('vocab/all') || route.startsWith('it/words')) {
        const previous = EG.storage.get('wordDirection');
        for (const dir of ['ru-en', 'en-ru', 'mix', previous]) {
          view.querySelector('.word-direction input[value="' + dir + '"]').click();
          const from = view.querySelector('.word-prompt span[lang]').lang;
          const to = view.querySelector('.opt-text').lang;
          if ((dir !== 'mix' && from + '-' + to !== dir) || EG.storage.get('wordDirection') !== dir)
            errors.push(route + ' — направление перевода ' + dir);
        }
      }
      if (content.length < 8 || /Что-то пошло не так|не найден|не удалось сохранить/i.test(content))
        errors.push(route + ' — ' + content.slice(0, 120));
      if (document.documentElement.scrollWidth > innerWidth + 1) errors.push(route + ' — ширина');
      if (view.querySelector('.player') && document.querySelector('#bottom-nav').offsetHeight)
        errors.push(route + ' — панель навигации в занятии');
      const intro = view.querySelector('.ex-intro .big-phrase');
      if (intro && intro.getBoundingClientRect().top < 0) errors.push(route + ' — скрыто начало фразы');
      const quiz = view.querySelector('.story-actions .primary');
      if (quiz) {
        quiz.scrollIntoView();
        quiz.click();
        await wait(300);
        const question = view.querySelector('.ex-card .ex-label')?.getBoundingClientRect();
        if (!question || question.top < 0 || question.top >= innerHeight)
          errors.push(route + ' — начало задания вне экрана');
      }
      for (const el of view.querySelectorAll('.option, .icon-btn, .back-link, .pass-toggle, .type-input, .toggle, .word-direction label')) {
        if (el.offsetWidth && (el.offsetWidth < 48 || el.offsetHeight < 48))
          errors.push(route + ' — малая область нажатия ' + el.className);
      }
      if (route.startsWith('talk/') || route.startsWith('chat/')) {
        // При первом открытии чата собеседник ещё печатает. Повторный вход открывает готовую реплику.
        if (route.startsWith('chat/')) await go(route);
        if (document.activeElement.matches('textarea, input')) errors.push(route + ' — автоматический ввод');
        const choices = view.querySelector('.chat-controls .btn.ghost, [aria-label="Варианты ответа"]');
        choices?.click();
        await wait(100);
        if (document.activeElement.matches('textarea, input')) errors.push(route + ' — клавиатура при выборе варианта');
      }
      if (route === 'settings' && !/EnglishGo · версия \d+\.\d+\.\d+/.test(content))
        errors.push('Не видна версия приложения в настройках');
      if (route === 'grammar' && !view.querySelector('.gr-test a[href="#/grammar/tense-test"]'))
        errors.push('Нет входа в тест по временам');
      if (route === 'grammar/tense-test') {
        const hint = view.querySelector('.gr-card details');
        if (!hint || hint.open || !view.querySelector('.gr-q mark') || document.querySelector('#bottom-nav').offsetHeight)
          throw Error('Не удалось открыть задание со свёрнутой подсказкой');
        hint.querySelector('summary').click();
        const line = hint.querySelector('.tt-tl svg[role="img"]');
        if (!line?.getBoundingClientRect().width || !line.querySelector('.tt-now') ||
            !hint.querySelector('.tt-tl figcaption')?.textContent || hint.scrollWidth > hint.clientWidth + 1)
          errors.push('Проверьте шкалу времени в подсказке');
        if (!hint.open || !hint.querySelector('.gr-ex-ru') || !hint.querySelector('mark') ||
            EG.tenses.data.list.some(t => hint.innerText.includes(t.name)) ||
            view.querySelectorAll('.gr-card .option:enabled').length !== 4 || view.querySelector('.gr-fb'))
          errors.push('Проверьте подсказку и доступность вариантов ответа');
      }
      if (route === 'vocab') {
        const label = view.querySelector('.ring-label').getBoundingClientRect();
        const stats = view.querySelector('.finish-nums').getBoundingClientRect();
        if (label.right > stats.left + 1 && label.bottom > stats.top + 1)
          errors.push('Подпись прогресса перекрывает статистику');
      }
    }

    await go('home');
    const more = document.querySelector('[data-nav-more]');
    if (more.offsetWidth) {
      more.click();
      const menu = document.querySelector('.sheet-inner');
      await Promise.race([Promise.all(menu.getAnimations().map(anim => anim.finished)), wait(3000)]);
      const settings = menu.querySelector('[data-nav="settings"]');
      menu.scrollTop = menu.scrollHeight;
      if (!settings.offsetWidth || settings.getBoundingClientRect().bottom > more.parentNode.getBoundingClientRect().top + 1)
        errors.push('Панель навигации закрывает настройки');
      EG.mobile.back();
      if (more.getAttribute('aria-expanded') !== 'false') errors.push('Меню не закрылось');
    }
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

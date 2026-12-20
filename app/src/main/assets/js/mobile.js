/* Канал доступен только главной странице из APK. Длинные копии передаются частями. */
(function (EG) {
  'use strict';
  const channel = window.EnglishGo;
  const waiting = new Map();
  let next = 0, buffer = '', pausedAt = 0, idle = 0;
  channel.onmessage = function (event) {
    const s = event.data;
    if (s[0] === '+') { buffer += s.slice(1); return; }
    const match = /^(\d+)([=!])/.exec(s);
    if (!match) return;
    const body = buffer + s.slice(match[0].length);
    buffer = '';
    const n = Number(match[1]), job = waiting.get(n);
    if (!job) return;
    waiting.delete(n);
    if (match[2] === '!') return job.reject(new Error(body));
    try { job.resolve(JSON.parse(body)); } catch (e) { job.reject(e); }
  };
  async function call(op, params, previous) {
    const id = ++next;
    const raw = JSON.stringify({ ...params, op, id });
    if (raw.length > 48 * 1024 * 1024) throw new Error('Слишком много данных для одной операции.');
    // Фиксируем значения до ожидания, чтобы следующий ответ не изменил уже собранный пакет.
    if (previous) await previous;
    return new Promise(function (resolve, reject) {
      waiting.set(id, { resolve, reject });
      try {
        let start = 0;
        while (raw.length - start > 48000) {
          let end = start + 48000;
          if (/[\uD800-\uDBFF]/.test(raw[end - 1])) end--;
          channel.postMessage('+' + raw.slice(start, end));
          start = end;
        }
        channel.postMessage('=' + raw.slice(start));
      } catch (err) { waiting.delete(id); reject(err); }
    });
  }

  let state = null;
  function save(kind, data) {
    state = { route: location.hash || '#/home', kind, data };
    return EG.db.put('session', state);
  }
  function finish() {
    state = null;
    return EG.db.put('session', { route:'#/home', kind:'', data:null });
  }
  function restore(kind) {
    return state && state.route === location.hash && state.kind === kind ? state.data : null;
  }
  function back() {
    if (document.querySelector('.overlay.show')) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    } else if (document.querySelector('#more-sheet:not([hidden])')) {
      document.querySelector('[data-nav-more]').click();
    } else if (document.querySelector('.word-pop:not([hidden])')) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    } else if (location.hash && location.hash !== '#/home') {
      if (history.length > 1) history.back();
      else EG.router.go('home');
    } else return false;
    return true;
  }
  function pause() {
    if (pausedAt) return;
    pausedAt = performance.now();
    document.documentElement.classList.add('paused');
    EG.ui.stopSpeech();
    EG.bus.emit('pause');
  }
  function resume() {
    if (!pausedAt) return;
    idle += performance.now() - pausedAt;
    pausedAt = 0;
    document.documentElement.classList.remove('paused');
    EG.bus.emit('resume');
    EG.ui.loadVoices().then(function () {
      if (location.hash === '#/settings' && !document.querySelector('.overlay')) EG.router.refresh();
    });
  }
  EG.mobile = {
    call, save, restore, finish, back, pause, resume,
    now: () => (pausedAt || performance.now()) - idle,
    get paused() { return !!pausedAt; },
    start: function (row) {
      if (row && /^#\/[a-z]+(?:\/[A-Za-z0-9._%~-]+)*$/.test(row.route)) {
        state = row;
        history.replaceState(null, '', row.route);
      }
      window.addEventListener('hashchange', function () { save('', null); });
    }
  };
})(window.EG = window.EG || {});

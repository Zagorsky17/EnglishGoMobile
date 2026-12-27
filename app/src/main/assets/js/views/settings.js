/* views/settings.js — настройки, экспорт/импорт прогресса, сброс */
(function (EG) {
  'use strict';

  var h = EG.ui.h, icon = EG.ui.icon;
  EG.views = EG.views || {};


  function field(label, control, hint) {
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint ? h('span', { class: 'muted small' }, hint) : null);
  }

  function segmented(key, options, onChange) {
    var cur = EG.storage.get(key);
    var wrap = h('div', { class: 'segmented', role: 'radiogroup' });
    options.forEach(function (o) {
      var b = h('button', { type: 'button', class: o[0] === cur ? 'active' : '', role: 'radio', 'aria-checked': o[0] === cur ? 'true' : 'false', onclick: function () {
        EG.storage.set(key, o[0]);
        wrap.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); x.setAttribute('aria-checked', 'false'); });
        b.classList.add('active'); b.setAttribute('aria-checked', 'true');
        if (onChange) onChange(o[0]);
      } }, o[1]);
      wrap.appendChild(b);
    });
    return wrap;
  }

  function toggle(key, label, onChange, hint) {
    var input = h('input', { type: 'checkbox', checked: EG.storage.get(key) ? true : null, onchange: function () { EG.storage.set(key, input.checked); if (onChange) onChange(input.checked); } });
    return h('label', { class: 'toggle' }, input, h('span', { class: 'toggle-ui' }),
      h('span', { class: 'toggle-text' }, label, hint ? h('span', { class: 'muted small' }, hint) : null));
  }

  function numberInput(key, min, max, step) {
    var i = h('input', { class: 'input', type: 'number', min: min, max: max, step: step || 1, value: EG.storage.get(key),
      onchange: function () { EG.storage.set(key, Number(i.value)); i.value = EG.storage.get(key); } });
    return i;
  }

  async function doExport() {
    if (!await EG.ui.confirm('Сохранить копию без пароля?', 'Любой, у кого есть файл, сможет прочитать имя, историю ответов и переписки. Выберите надёжное место для хранения.', 'Выбрать файл')) return;
    try {
      if (await EG.db.saveBackup()) {
        await EG.state.setMeta('lastExportTs', Date.now());
        EG.ui.toast('Копия сохранена', 'good');
      }
    } catch (e) { EG.ui.toast(e.message, 'bad'); }
  }

  async function doImport() {
    try {
      const obj = await EG.mobile.call('open');
      if (obj == null) return;
      var res = EG.db.validateBackup(obj);
      if (!res.ok) {
        EG.ui.modal({ title: 'Файл не подходит', body: h('div', null,
          h('p', null, 'Импорт отменён, текущий прогресс не изменён.'),
          h('ul', { class: 'plain errors' }, res.errors.map(function (e) { return h('li', null, e); }))) });
        return;
      }
      var s = res.summary;
      // защита от случайного импорта старой копии поверх свежего прогресса
      var warnOld = [];
      var fileDay = res.exportedAt ? EG.util.dateKey(new Date(res.exportedAt)) : '';
      var lastActive = EG.state.meta.lastActiveDate || '';
      if (fileDay && lastActive && fileDay < lastActive) warnOld.push('Файл сохранён ' + new Date(res.exportedAt).toLocaleDateString('ru-RU') + ', а вы занимались позже — последние занятия будут потеряны.');
      if (s.answers < (EG.state.meta.totalAnswers || 0) && s.answers < 5000) warnOld.push('В файле меньше ответов (' + s.answers + '), чем сейчас (' + EG.state.meta.totalAnswers + ').');
      EG.ui.modal({
        title: 'Восстановить прогресс?',
        body: h('div', null,
          h('p', null, (obj.schemaVersion === 4 ? 'Все разделы будут заменены данными из файла' : 'Основные разделы будут заменены данными из файла') + (res.exportedAt ? ' от ' + new Date(res.exportedAt).toLocaleString('ru-RU') : '') + '. Импорт можно будет отменить.'),
          warnOld.length ? h('div', { class: 'notice warn' }, icon('mistakes'), h('div', null, warnOld.map(function (w) { return h('p', { class: 'small' }, w); }))) : null,
          h('ul', { class: 'plain' },
            obj.schemaVersion === 4 ? h('li', null, 'Тем грамматики, заданий и глаголов: ', [s.grammar,s.gtItems,s.ivItems].join(' / ')) : null,
            h('li', null, 'Карточек SRS: ', h('strong', null, s.cards)),
            h('li', null, 'Ответов в истории: ', h('strong', null, s.answers)),
            h('li', null, 'Ошибок: ', h('strong', null, s.mistakes)),
            h('li', null, 'Уроков и диалогов: ', h('strong', null, s.lessons + s.dialogues)),
            h('li', null, 'Дней статистики: ', h('strong', null, s.stats)),
            h('li', null, 'Переписок и игр: ', h('strong', null, (s.chats || 0) + ' / ' + (s.games || 0))),
            h('li', null, 'Слов в тренажёре: ', h('strong', null, s.words || 0))),
          res.warnings.length ? h('details', null, h('summary', null, 'Предупреждения (' + res.warnings.length + ')'),
            h('ul', { class: 'plain small' }, res.warnings.map(function (w) { return h('li', null, w); }))) : null),
        actions: [{ label: 'Отмена', value: false }, { label: 'Восстановить', value: true, primary: true }]
      }).then(function (ok) {
        if (!ok) return;
        restore(() => EG.db.importValidated(res));
      });
    } catch (e) { EG.ui.toast(e instanceof SyntaxError ? 'Файл повреждён. Прогресс не изменён.' : e.message, 'bad'); }
  }

  async function restore(operation) {
    const blocker = h('div', { class:'overlay show' },
      h('div', { class:'modal', role:'status' }, 'Сохранение данных…'));
    document.body.appendChild(blocker);
    try { await operation(); }
    catch (e) { blocker.remove(); EG.ui.toast(e.message, 'bad'); return; }

    history.replaceState(null, '', '#/home');
    location.reload();
  }
  EG.views.settings = function (root) {
    const audio = EG.ui.audio();
    const engine = h('select', { class:'input', onchange: async () => {
      await EG.ui.loadVoices(engine.value);
      EG.storage.set('voice','');
      EG.storage.set('backupVoice','');
      EG.router.refresh();
    } }, h('option', { value:'' }, 'Системный'), audio.engines.map(e => h('option', { value:e.name }, e.label)));
    engine.value = audio.engine;
    const reserve = h('select', { class:'input', onchange: () => EG.storage.set('backupVoice',reserve.value) },
      h('option', { value:'' }, 'Автоматически'), audio.voices.filter(v => v.localService).map(v =>
        h('option', { value:v.name }, v.name + ' · ' + v.lang)));
    reserve.value = EG.storage.get('backupVoice');
    if (reserve.selectedIndex < 0) reserve.selectedIndex = 0;
    const online = h('input', { type:'checkbox', checked:audio.online, onchange: async () => {
      online.disabled = true;
      await EG.mobile.call('online', { enable:online.checked }).catch(err => EG.ui.toast(err.message, 'bad'));
      await EG.ui.loadVoices();
      EG.router.refresh();
    } });
    var voices = EG.ui.usableVoices();
    var hasOnline = EG.ui.voices().some(function (v) { return v.localService === false; });
    var voiceSelect = h('select', { class: 'input', onchange: function () { EG.storage.set('voice', voiceSelect.value); } },
      h('option', { value: '' }, 'Автоматически'),
      voices.map(function (v) { return h('option', { value: v.name }, v.name + ' (' + v.lang + ')' + (v.localService === false ? ' · онлайн' : ' · офлайн')); }));
    voiceSelect.value = EG.storage.get('voice');
    if (voiceSelect.selectedIndex < 0) voiceSelect.selectedIndex = 0;
    var rate = h('input', { type: 'range', min: 0.6, max: 1.3, step: 0.05, value: EG.storage.get('rate'), onchange: function () { EG.storage.set('rate', Number(rate.value)); } });
    var testVoice = h('button', { class: 'btn ghost sm', type: 'button', onclick: function () { EG.ui.speak('Hi! How are you doing today?'); } }, icon('speaker'), 'Проверить голос');

    var nameInput = h('input', { class: 'input', type: 'text', maxlength: 30, value: EG.storage.get('name'), placeholder: 'Как к вам обращаться', onchange: function () { EG.storage.set('name', nameInput.value.trim()); } });

    const version = h('span', null, 'EnglishGo');
    EG.mobile.call('appVersion').then(value => {
      version.textContent = 'EnglishGo · версия ' + value;
    }).catch(() => { version.textContent = 'EnglishGo · версия недоступна'; });

    root.append(
      EG.ui.pageHead('Настройки', version),
      h('div', { class: 'grid-2' },
        h('section', { class: 'card' },
          h('h3', { class: 'card-title' }, 'Обучение'),
          field('Ваш уровень', segmented('level', EG.LEVELS.map(function (l) { return [l, l]; })),
            'A1 — начальный · A2 — элементарный · B1 — средний · B2 — выше среднего · C1 — продвинутый. Материал дополнительно подстраивается под ваши ответы.'),
          field('Цель в день, XP', numberInput('dailyGoal', 10, null, 10), '≈10 XP за верный ответ. 60 XP — около 10 минут. Верхнего предела нет, минимум — 10.'),
          field('Новых выражений в день', numberInput('newPerDay', 0, 40), 'Оптимально 5–12: новое без перегрузки повторений.'),
          toggle('talkHints', 'Показывать задачу (по-русски) в «Разговоре» и в чатах'),
          toggle('chatFeedback', 'Чаты: показывать разбор ответа сразу', null, 'Иначе разбор открывается по нажатию на значок у вашего сообщения — так переписка больше похожа на настоящую.'),
          field('Имя', nameInput)),
        h('section', { class: 'card' },
          h('h3', { class: 'card-title' }, 'Интерфейс и звук'),
          field('Тема', segmented('theme', [['auto', 'Системная'], ['light', 'Светлая'], ['dark', 'Тёмная']], function () { EG.app.applyTheme(); })),
          toggle('compact', 'Компактный режим', function () { EG.app.applyTheme(); }),
          toggle('speech', 'Озвучка английских фраз', function () { EG.router.refresh(); }),
          voices.length && EG.storage.get('speech') ? toggle('autoSpeak', 'Автоматически произносить фразы', null,
            'Реплики собеседника, новые выражения и задания на аудирование будут звучать сразу при появлении. Если выключено — только по кнопке с динамиком.') : null,
          field('Синтезатор речи', engine),
          h('label', { class:'toggle' }, online, h('span', { class:'toggle-ui' }),
            h('span', { class:'toggle-text' }, 'Разрешить онлайн-голоса', h('span', { class:'muted small' },
              'Синтезатор может отправлять текст своему сервису. После смены синтезатора разрешение потребуется снова.'))),
          h('button', { class:'btn ghost sm', onclick: () => EG.mobile.call('voiceSettings') }, 'Настроить голоса Android'),
          voices.length ? h('div', null,
            field('Голос', voiceSelect, 'Используются голоса системы. Офлайн-голоса работают без интернета.'),
            field('Резервный офлайн-голос', reserve),
            field('Скорость речи', rate),
            EG.storage.get('speech') ? testVoice : null) :
            h('p', { class: 'notice warn small' }, icon('speaker'), hasOnline
              ? 'В системе есть только сетевые английские голоса. Включите «Разрешить онлайн-голоса» или установите офлайн-голос в настройках системы.'
              : 'Нажмите «Настроить голоса Android» и установите английский голос в настройках синтезатора. Пока голос недоступен, вместо озвучки в занятиях появится текст.'))),
      h('section', { class: 'card' },
        h('h3', { class: 'card-title' }, 'Резервное копирование'),
        h('p', { class:'muted' }, 'Прогресс и настройки хранятся на устройстве. Сохраните копию перед обновлением или удалением приложения.'),
        h('div', { class: 'row gap wrap' },
          h('button', { class: 'btn primary', onclick: doExport }, icon('download'), 'Экспорт прогресса'),
          h('button', { class: 'btn ghost', onclick: doImport }, icon('upload'), 'Импорт прогресса'),
          EG.state.hasUndoImport ? h('button', { class: 'btn ghost', onclick: function () {
            EG.ui.confirm('Отменить последний импорт или сброс?', 'Вернутся данные до импорта или сброса. Все ответы и изменения после него будут потеряны.', 'Отменить импорт').then(function (ok) {
              if (!ok) return;
              restore(EG.db.undo);
            });
          } }, 'Отменить последний импорт / сброс') : null),
        h('p', { class:'muted small' }, 'JSON включает все разделы. Настройку онлайн-голосов нужно включать отдельно. Импорт и сброс можно отменить до следующей замены данных.')),
      h('section', { class: 'card danger-zone' },
        h('h3', { class: 'card-title' }, 'Сброс'),
        h('p', { class: 'muted' }, 'Сбрасывает карточки, историю ответов, ошибки и статистику основных разделов.'),
        h('button', { class: 'btn danger', onclick: function () {
          EG.ui.confirm('Сбросить прогресс основных разделов?', 'Сброс можно будет отменить сразу после него, но надёжнее сначала сделать экспорт.', 'Сбросить', true).then(function (ok) {
            if (!ok) return;
            restore(EG.db.wipe);
          });
        } }, icon('trash'), 'Сбросить прогресс')),
      h('p', { class: 'muted small center' }, 'EnglishGo · работает полностью офлайн · формат данных v' + EG.db.SCHEMA_VERSION));
  };
})(window.EG = window.EG || {});

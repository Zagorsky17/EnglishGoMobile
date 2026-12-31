/* Доступ к SQLite и переносимые копии EnglishGo. */
(function (EG) {
  'use strict';
  const base = ['cards','answers','mistakes','lessons','dialogues','stats','meta','games','chats','words'];
  const extra = ['grammar','gtItems','gtDays','ivItems','ivDays'];
  const names = base.concat(extra);
  let changes = [], scheduled = null, tail = Promise.resolve(), failed = false, replacing = false;

  // Все изменения одного ответа, включая расписание и позицию, уходят одной транзакцией.
  function queue(change) {
    if (failed || replacing) return Promise.reject(new Error('Запись приостановлена.'));
    changes.push(change);
    if (!scheduled) {
      const previous = tail;
      scheduled = tail = Promise.resolve().then(function () {
        const batch = changes;
        changes = [];
        scheduled = null;
        return EG.mobile.call('batch', { changes: batch }, previous);
      }).catch(function (err) {
        if (!failed) EG.bus.emit('db-error');
        failed = true;
        throw err;
      });
    }
    return scheduled;
  }
  function put(section, row) { return queue(['put', section, row]); }
  function getAll(section) { return EG.mobile.call('read', { section }, tail); }
  function saveBackup() { return EG.mobile.call('save', {}, tail); }

  function isStr(v) { return typeof v === 'string' && v.length > 0 && v.length < 500; }
  function isDate(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const date = new Date(v + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(v);
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function num(v, d) { return isNum(v) ? v : d; }
  function str(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }
  function clampNum(v, a, b, d) { return isNum(v) ? Math.min(b, Math.max(a, v)) : d; }
  var VERDICTS = ['great', 'good', 'understood', 'partial', 'awkward', 'miss'];

  // типы служебных значений профиля: строка из backup в числовом поле ломала XP и таймеры
  var META_TYPES = {
    totalXp: 'number', streak: 'number', bestStreak: 'number', skill: 'number', totalAnswers: 'number',
    totalCorrect: 'number', createdAt: 'number', lastExportTs: 'number', lastActiveDate: 'date', levelHintShown: 'string',
    passedUnits: 'ids', spoken: 'ids',
    favorites: 'ids', // избранные выражения (id из словаря), новые — в начале
    favPhrases: 'phrases' // избранные ответы из чатов и «Разговора»: [{en, ru, ask, askRu, ts}], новые — в начале
  };
  function sanitizeMeta(key, value) {
    var t = META_TYPES[key];
    if (!t) return undefined; // неизвестные ключи не импортируем
    if (t === 'number') {
      if (!isNum(value)) return undefined;
      if (key === 'skill') return Math.min(2, Math.max(-2, value));
      return value >= 0 ? value : undefined;
    }
    if (t === 'ids') {
      if (!Array.isArray(value)) return undefined;
      return value.filter(function (id, i) { return isStr(id) && id.length <= 200 && value.indexOf(id) === i; }).slice(0, 2000);
    }
    if (t === 'phrases') {
      if (!Array.isArray(value)) return undefined;
      var seen = Object.create(null);
      return value.filter(function (p) {
        if (!p || !isStr(p.en) || p.en.length > 300) return false;
        var k = p.en.trim().toLowerCase();
        if (seen[k]) return false;
        seen[k] = true;
        return true;
      }).slice(0, 2000).map(function (p) {
        return { en: p.en.trim(), ru: str(p.ru, 300), ask: str(p.ask, 300), askRu: str(p.askRu, 300), ts: num(p.ts, 0) };
      });
    }
    if (t === 'date') return value === '' || isDate(value) ? value : undefined;
    return typeof value === 'string' ? value.slice(0, 40) : undefined;
  }

  // Валидатор возвращает очищенную запись или null (запись отбрасывается)
  var VALIDATORS = {
    cards: function (r) {
      if (!isStr(r.id) || !isNum(r.due)) return null;
      return {
        id: r.id, due: r.due,
        reps: num(r.reps, 0), lapses: num(r.lapses, 0), ease: Math.max(1.3, num(r.ease, 2.5)),
        interval: Math.max(0, num(r.interval, 0)), step: num(r.step, 0),
        lastReview: isNum(r.lastReview) ? r.lastReview : null,
        correct: num(r.correct, 0), wrong: num(r.wrong, 0),
        difficulty: Math.min(1, Math.max(0, num(r.difficulty, 0.3))),
        state: ['new', 'learning', 'review', 'mastered'].indexOf(r.state) >= 0 ? r.state : 'new',
        addedAt: num(r.addedAt, Date.now())
      };
    },
    answers: function (r) {
      if (!isNum(r.ts) || !isStr(r.itemId) || typeof r.correct !== 'boolean') return null;
      var out = {
        ts: r.ts, itemId: r.itemId, correct: r.correct,
        exerciseType: isStr(r.exerciseType) ? r.exerciseType : 'unknown',
        userAnswer: typeof r.userAnswer === 'string' ? r.userAnswer.slice(0, 500) : '',
        expected: typeof r.expected === 'string' ? r.expected.slice(0, 500) : '',
        ms: num(r.ms, 0)
      };
      if (isNum(r.id)) out.id = r.id;
      return out;
    },
    mistakes: function (r) {
      if (!isStr(r.itemId) || !isNum(r.count)) return null;
      var ref = r.ref && typeof r.ref === 'object' ? {} : null;
      if (ref) Object.keys(r.ref).forEach(function (k) { var v = r.ref[k]; if (isStr(v) || isNum(v)) ref[k] = v; });
      return {
        itemId: r.itemId, count: Math.max(1, r.count), firstTs: num(r.firstTs, Date.now()), lastTs: num(r.lastTs, Date.now()),
        resolved: !!r.resolved, rightStreak: num(r.rightStreak, 0),
        kind: ['vocab', 'turn', 'dlg', 'chat'].indexOf(r.kind) >= 0 ? r.kind : 'vocab', type: str(r.type, 40),
        lastUserAnswer: str(r.lastUserAnswer, 500), expected: str(r.expected, 500), prompt: str(r.prompt, 500), note: str(r.note, 500), ref: ref
      };
    },
    lessons: function (r) {
      if (!isStr(r.id)) return null;
      return { id: r.id, status: 'done', score: clampNum(r.score, 0, 100, 0), completions: num(r.completions, 1), completedAt: num(r.completedAt, 0) };
    },
    dialogues: function (r) {
      if (!isStr(r.id)) return null;
      return {
        id: r.id, kind: ['dialogue', 'talk', 'story', 'chat', 'text', 'convo'].indexOf(r.kind) >= 0 ? r.kind : 'dialogue',
        bestScore: clampNum(r.bestScore, 0, 100, 0), lastScore: clampNum(r.lastScore, 0, 100, 0),
        naturalness: isNum(r.naturalness) ? r.naturalness : null, completions: num(r.completions, 1), lastTs: num(r.lastTs, 0)
      };
    },
    stats: function (r) {
      if (!isDate(r.date)) return null;
      return {
        date: r.date, xp: num(r.xp, 0), reviews: num(r.reviews, 0), newItems: num(r.newItems, 0),
        correct: num(r.correct, 0), wrong: num(r.wrong, 0), minutes: num(r.minutes, 0), dialogues: num(r.dialogues, 0)
      };
    },
    meta: function (r) {
      if (!isStr(r.key) || !('value' in r) || r.key === 'preImportBackup') return null;
      var v = sanitizeMeta(r.key, r.value);
      return v === undefined ? null : { key: r.key, value: v };
    },
    games: function (r) {
      if (!isStr(r.id)) return null;
      return { id: r.id, best: num(r.best, 0), plays: num(r.plays, 0), lastScore: num(r.lastScore, 0), lastTs: num(r.lastTs, 0) };
    },
    chats: function (r) {
      if (!isStr(r.id) || !isStr(r.contactId) || !Array.isArray(r.messages) || r.messages.length > 500 || r.messages.some(m => !m || typeof m.text !== 'string' || m.text.length > 1000 || !['me','them'].includes(m.from))) return null;
      var msgs = r.messages.filter(function (m) { return m && typeof m === 'object' && typeof m.text === 'string' && (m.from === 'me' || m.from === 'them'); })
        .slice(-500).map(function (m) {
          var out = { from: m.from, text: m.text.slice(0, 1000), ts: num(m.ts, 0) };
          if (typeof m.ru === 'string') out.ru = m.ru.slice(0, 1000);
          if (m.read) out.read = true;
          if (m.system) out.system = true;
          if (isStr(m.ep)) out.ep = m.ep;
          if (isStr(m.node)) out.node = m.node;
          if (m.ev && typeof m.ev === 'object' && VERDICTS.indexOf(m.ev.verdict) >= 0) {
            out.ev = { verdict: m.ev.verdict, correct: !!m.ev.correct, partial: !!m.ev.partial,
              naturalness: clampNum(m.ev.naturalness, 0, 100, 0), note: str(m.ev.note, 500), message: str(m.ev.message, 300) };
          }
          return out;
        });
      return {
        id: r.id, contactId: r.contactId, messages: msgs, nodeId: isStr(r.nodeId) ? r.nodeId : '',
        phase: ['enter', 'reply', 'done'].indexOf(r.phase) >= 0 ? r.phase : 'reply',
        turns: num(r.turns, 0), scoreSum: num(r.scoreSum, 0), done: !!r.done, score: clampNum(r.score, 0, 100, 0),
        completed: !!r.completed, xp: num(r.xp, 0), startedTs: num(r.startedTs, 0), lastTs: num(r.lastTs, 0), readTs: num(r.readTs, 0)
      };
    },
    words: function (r) {
      if (!isStr(r.id) || !isNum(r.due)) return null;
      return {
        id: r.id, due: r.due, box: Math.round(clampNum(r.box, 0, 7, 0)),
        correct: num(r.correct, 0), wrong: num(r.wrong, 0), streak: num(r.streak, 0),
        firstTs: num(r.firstTs, 0), lastTs: num(r.lastTs, 0), learnedTs: num(r.learnedTs, 0)
      };
    }
  };


  function moduleRecord(name, r) {
    if (name.endsWith('Days')) {
      if (!isDate(r.date)) return null;
      return { date:r.date, answers:r.answers, correct:r.correct, sessions:r.sessions };
    }
    if (!isStr(r.id)) return null;
    if (name === 'grammar') {
      if (!Array.isArray(r.recent) || !r.recent.every(n => n === 0 || n === 1) ||
          !r.mistakes || typeof r.mistakes !== 'object' || Array.isArray(r.mistakes) ||
          !Object.values(r.mistakes).every(n => Number.isSafeInteger(n) && n >= 0)) return null;
      return { id:r.id, seen:r.seen, quick:r.quick, attempts:r.attempts, correct:r.correct,
        lastTs:r.lastTs, mistakes:r.mistakes, recent:r.recent.slice(-10) };
    }
    if (!Number.isInteger(r.box) || r.box < 0 || r.box > 6) return null;
    return { id:r.id, box:r.box, due:r.due, seen:r.seen, right:r.right, wrong:r.wrong, lastTs:r.lastTs };
  }

  function safe(value, depth) {
    if (depth > 10) return false;
    if (typeof value === 'string') return value.length <= 16000;
    if (typeof value === 'number') return isFinite(value) && Math.abs(value) <= 8640000000000000;
    if (!value || typeof value !== 'object') return true;
    if (Array.isArray(value)) return value.length <= 20000 && value.every(x => safe(x, depth + 1));
    const keys = Object.keys(value);
    return keys.length <= 2000 && keys.every(k => k.length <= 500 &&
      !['__proto__','constructor','prototype'].includes(k) && safe(value[k], depth + 1));
  }

  function validateBackup(obj) {
    const bad = msg => ({ ok:false, errors:[msg] });
    if (!obj || obj.app !== 'EnglishGo' || ![1,2,3,4].includes(obj.schemaVersion) ||
        !obj.stores || typeof obj.stores !== 'object' || !safe(obj, 0)) return bad('Формат, версия или структура файла не поддерживаются.');
    const raw = obj.stores, v = obj.schemaVersion;
    if (Object.keys(raw).some(k => !names.includes(k))) return bad('В файле есть неизвестные разделы.');
    const stores = {}, summary = {}, warnings = [];
    if (v < 4 && extra.some(k => k in raw)) return bad('Версия файла не соответствует набору разделов.');
    if (v < 4) warnings.push('Прогресс грамматики и неправильных глаголов на устройстве сохранится.');
    for (const name of v === 4 ? names : base) {
      let rows = raw[name];
      if (rows === undefined && ((v < 2 && ['games','chats'].includes(name)) || (v < 3 && name === 'words'))) rows = [];
      if (Array.isArray(rows) && rows.length > (name === 'words' ? 10000 : name === 'chats' ? 500 : 15000))
        return bad('Превышено допустимое число записей в разделе «' + name + '».');
      if (!Array.isArray(rows)) return bad('Отсутствует или повреждён раздел «' + name + '».');
      if (name === 'answers' && rows.length > 5000) warnings.push('В истории останутся последние 5 000 ответов. Общие показатели сохранятся.');
      const ids = new Set();
      stores[name] = [];
      for (const r of rows) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return bad('Неверная запись в разделе «' + name + '».');
        if (name === 'meta' && Array.isArray(r.value) && r.value.length > 2000) return bad('Слишком много избранных записей.');
        if (name === 'chats' && r.messages && JSON.stringify(r).length > 500000) return bad('Слишком большая переписка.');
        const rec = base.includes(name) ? VALIDATORS[name](r) : moduleRecord(name, r);
        if (!rec) return bad('Повреждена запись в разделе «' + name + '».');
        if (Object.entries(rec).some(([key,x]) => typeof x === 'number' && key in r && !isNum(r[key])))
          return bad('Некорректное число в разделе «' + name + '».');
        if (extra.includes(name) && Object.entries(rec).some(([k,x]) =>
            !['id','date','recent','mistakes'].includes(k) && (!Number.isSafeInteger(x) || x < 0))) return bad('Некорректная статистика занятия.');
        if (name === 'meta' && Array.isArray(r.value) && rec.value.length !== r.value.length)
          return bad('В файле есть повреждённые или повторяющиеся избранные записи.');
        if (name === 'stats' && Object.values(rec).some(x => typeof x === 'number' && x < 0))
          return bad('Статистика содержит отрицательные значения.');
        const key = name === 'meta' ? rec.key : name === 'mistakes' ? rec.itemId : rec.date || rec.id;
        if (name !== 'answers' && (ids.has(key) || ['constructor','prototype','__proto__'].includes(key))) return bad('Неоднозначный идентификатор в разделе «' + name + '».');
        ids.add(key);
        stores[name].push(rec);
      }
      if (name === 'answers' && rows.length > 5000) stores[name] = stores[name].slice(-5000);
      summary[name] = stores[name].length;
    }
    if ('settings' in obj && (!obj.settings || typeof obj.settings !== 'object' || Array.isArray(obj.settings))) return bad('Неверные настройки.');
    const settings = obj.settings ? EG.storage.sanitize(obj.settings) : null;
    if (settings) settings.onlineVoices = false;
    return { ok:true, stores, settings, summary, warnings, exportedAt: typeof obj.exportedAt === 'string' && Number.isFinite(Date.parse(obj.exportedAt)) ? obj.exportedAt : '' };
  }

  async function replace(data) {
    const ops = [['clear','session']];
    for (const name of Object.keys(data.stores)) {
      ops.push(['clear',name]);
      for (const row of data.stores[name]) ops.push(['put',name,row]);
    }
    if (data.settings) ops.push(['put','settings',data.settings]);
    return restore('replace', { changes: ops });
  }
  async function restore(op, args) {
    if (replacing) throw new Error('Восстановление уже началось.');
    replacing = true;
    try {
      await EG.mobile.call(op, args, tail);
    } catch (error) {
      replacing = false;
      throw error;
    }
  }
  EG.db = {
    SCHEMA_VERSION:4, put, getAll, sanitizeMeta, saveBackup, validateBackup, importValidated:replace,
    wipe: () => replace({ stores: Object.fromEntries(base.map(k => [k, []])) }),
    undo: () => restore('undo'),
    putMany: (name,rows) => Promise.all(rows.map(r => put(name,r))),
    del: (name,id) => queue(['remove',name,id]),
    clear: name => queue(['clear',name]),
    lastAnswers: () => EG.mobile.call('read', { section:'answers', recent:true }, tail).then(rows => rows.reverse()),
    pruneAnswers: limit => queue(['prune','answers',limit])
  };
})(window.EG = window.EG || {});

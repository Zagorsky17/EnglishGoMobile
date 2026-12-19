// Проверка собственного debug APK на эмуляторе. Node.js 22+.
import { execFileSync } from 'node:child_process';
const serial = process.env.ANDROID_SERIAL;
if (!/^emulator-\d+$/.test(serial)) throw Error('Укажите эмулятор в ANDROID_SERIAL');
const adb = (...args) => execFileSync('adb', ['-s',serial,...args],{encoding:'utf8'}).trim();
const pkg = 'io.github.zagorsky17.englishgo.debug';
const pid = adb('shell','pidof',pkg);
const port = adb('forward','tcp:0','localabstract:webview_devtools_remote_' + pid);
try {
  const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const tab = tabs.find(t => t.url.startsWith('https://appassets.androidplatform.net/assets/index.html'));
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  const pending = new Map();
  let next = 0;
  socket.onmessage = ({data}) => {
    const {id,result,error} = JSON.parse(data);
    if (!pending.has(id)) return;
    const {ok,fail} = pending.get(id);
    pending.delete(id);
    if (error || result.exceptionDetails) fail(new Error(JSON.stringify(error || result.exceptionDetails)));
    else ok(result.result.value);
  };
  await new Promise((ok,fail) => { socket.onopen = ok; socket.onerror = fail; });
  const run = expression => new Promise((ok,fail) => {
    const id = ++next;
    pending.set(id,{ok,fail});
    socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));
  });
  const sleep = ms => new Promise(ok => setTimeout(ok,ms));
  try {
    if (process.argv[2] === 'soak') {
      const start = Date.now(), duration = Number(process.argv[3] || 7200) * 1000;
      const routes = await run("EG.router.ROUTES.filter(r => r.nav).map(r=>r.path)");
      await run("document.querySelector('.modal .primary')?.click()");
      await sleep(350);
      let i = 0;
      while (Date.now() - start < duration) {
        const route = routes[i % routes.length];
        await run("EG.router.go('" + route + "')");
        await sleep(1500);
        const info = await run("({path:location.hash,len:document.querySelector('#view').innerText.length,err:document.body.innerText.includes('Что-то пошло не так'),heap:performance.memory?.usedJSHeapSize})");
        if (info.err || !info.len || info.path !== '#/' + route) throw Error(JSON.stringify(info));
        if (i % routes.length === 0) {
          const mem = adb('shell','dumpsys','meminfo',pid).split('\n').filter(l=>l.includes('TOTAL PSS') || l.includes('TOTAL ')).at(-1)?.trim();
          console.log(new Date().toISOString(),i,info.heap,mem);
        }
        i++;
        await sleep(1500);
      }
      console.log('OK',i,'переходов за', (Date.now()-start)/1000,'с');
    } else console.log(JSON.stringify(await run(process.argv[2]),null,2));
  } finally { socket.close(); }
} finally { adb('forward','--remove','tcp:' + port); }

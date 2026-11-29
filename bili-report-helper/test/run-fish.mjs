import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8903;
const CDP_PORT = 9343;
const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('没找到 Chrome / Edge，跳过端到端测试');
  process.exit(2);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(ROOT, urlPath === '/' ? '/test/mock-fish.html' : urlPath);
  if (!file.startsWith(ROOT)) return res.writeHead(403).end();
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end('not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    ws.onopen = () =>
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const mid = ++id;
            pending.set(mid, { res, rej });
            ws.send(JSON.stringify({ id: mid, method, params }));
          });
        },
        close() {
          try { ws.close(); } catch (_) {}
        },
      });
    ws.onerror = () => reject(new Error('ws error'));
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (!msg.id || !pending.has(msg.id)) return;
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
    };
  });
}

async function waitJson(url, timeout = 15000, method = 'GET') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const r = await fetch(url, { method });
      if (r.ok) return await r.json();
    } catch (_) {}
    await sleep(200);
  }
  throw new Error('CDP 未就绪: ' + url);
}

const HELPERS = String.raw`
window.__T = (() => {
  const deepAll = (root, sel) => {
    const out = [];
    const visit = (r, depth) => {
      if (!r || depth > 8) return;
      try { out.push(...r.querySelectorAll(sel)); } catch (e) {}
      let els = [];
      try { els = r.querySelectorAll('*'); } catch (e) {}
      for (const el of els) if (el.shadowRoot) visit(el.shadowRoot, depth + 1);
    };
    visit(root, 0);
    if (root && root.nodeType === 1 && root.shadowRoot) visit(root.shadowRoot, 0);
    return out;
  };
  const deepOne = (root, sel) => deepAll(root, sel)[0] || null;
  const payload = (h) => {
    try { return JSON.parse(decodeURIComponent(h.getAttribute('data-ly-json'))); } catch (e) { return null; }
  };
  const boxes = () => deepAll(document, '[data-ly-json]').filter(
    (h) => h.tagName === 'BILI-COMMENT-THREAD-RENDERER' || h.tagName === 'BILI-COMMENT-REPLY-RENDERER'
  );
  const leaf = (h) => (h.shadowRoot && h.shadowRoot.querySelector('bili-comment-renderer')) || h;
  const snap = () => boxes().map((h) => {
    const p = payload(h);
    const lf = leaf(h);
    const btn = deepOne(lf, '.brh-btn');
    const badge = deepOne(lf, '.ly-badge');
    return {
      rpid: p ? p.i : '',
      shown: lf.style.display !== 'none',
      boxShown: h.style.display !== 'none',
      btn: !!btn,
      btnText: btn ? btn.textContent.trim() : '',
      hasSvg: !!(btn && btn.querySelector('svg')),
      state: btn ? btn.dataset.state || '' : '',
      badge: badge ? badge.textContent.replace(/\s+/g, '') : '',
    };
  });
  return { deepAll, deepOne, payload, boxes, leaf, snap };
})();
`;

const P1 = String.raw`
(async () => {
  for (let i = 0; i < 40; i++) {
    if (__T.deepAll(document, '.ly-badge').length) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const s = __T.snap();
  const bar = document.querySelector('.ly-bar');
  const fish = __T.boxes().find((h) => (__T.payload(h) || {}).i === '2001');
  const lf = __T.leaf(fish);
  const btn = __T.deepOne(lf, '.brh-btn');
  if (btn) btn.click();
  await new Promise((r) => setTimeout(r, 2000));
  return JSON.stringify({
    rows: s,
    bar: bar ? bar.textContent.replace(/\s+/g, ' ').trim() : null,
    barBtn: bar && bar.lastElementChild ? bar.lastElementChild.textContent : null,
    barBtns: document.querySelectorAll('.ly-bar button').length,
    clickState: btn ? btn.dataset.state || '' : null,
  });
})()
`;

const P2 = String.raw`
(async () => {
  window.__brh.ly.mode(false);
  await new Promise((r) => setTimeout(r, 900));
  return JSON.stringify({ rows: __T.snap(), stats: window.__brh.ly.stats });
})()
`;

const P3 = String.raw`
(async () => {
  window.__brh.ly.mode(true);
  window.__brh.ly.net('inline');
  await new Promise((r) => setTimeout(r, 900));
  const bar = document.querySelector('.ly-bar');
  return JSON.stringify({ rows: __T.snap(), bar: bar ? bar.textContent.replace(/\s+/g, ' ').trim() : null });
})()
`;

const P4 = String.raw`
(async () => {
  window.__brh.ly.net('panel');
  await new Promise((r) => setTimeout(r, 700));
  const mask = document.querySelector('.ly-net-mask');
  const rows = [...document.querySelectorAll('.ly-row')];
  const fork = rows[0] ? rows[0].querySelector('.ly-row-a button') : null;
  const forkText = fork ? fork.textContent.trim() : '';
  const barBtn = document.querySelector('.ly-bar button:last-child');
  const barText = barBtn ? barBtn.textContent.trim() : '';
  const x = mask ? mask.querySelector('.ly-net-x') : null;
  if (x) x.click();
  await new Promise((r) => setTimeout(r, 400));
  const afterHidden = mask ? mask.hidden : null;
  const afterDisplay = mask ? getComputedStyle(mask).display : null;
  return JSON.stringify({
    open: !!mask,
    panelRows: rows.length,
    names: rows.map((r) => {
      const b = r.querySelector('b');
      return b ? b.textContent : '';
    }),
    forkText: forkText,
    barBtn: barText,
    afterHidden: afterHidden,
    afterDisplay: afterDisplay,
    comments: __T.snap().filter((r) => r.shown).length,
  });
})()
`;

let chrome = null;

try {
  await new Promise((r) => server.listen(PORT, r));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ly-chrome-'));
  chrome = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-extensions',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  const target = await waitJson(
    `http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(`http://127.0.0.1:${PORT}/test/mock-fish.html`)}`,
    20000,
    'PUT'
  );
  const cdp = await connect(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await sleep(900);

  for (const f of ['detector.js', 'harpoon-main.js', 'content.js']) {
    const code = fs.readFileSync(path.join(ROOT, f), 'utf8');
    await cdp.send('Runtime.evaluate', { expression: code, awaitPromise: false });
  }
  await sleep(2600);
  await cdp.send('Runtime.evaluate', { expression: HELPERS });

  const run = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return JSON.parse(r.result.value);
  };

  const p1 = await run(P1);
  const p2 = await run(P2);
  const p3 = await run(P3);
  const p4 = await run(P4);
  cdp.close();

  const by = (rows, id) => rows.find((r) => r.rpid === id) || {};
  const res = [];
  const check = (name, pass, extra) => res.push({ name, pass, extra });

  check('识别到四条评论', p1.rows.length === 4, `实测 ${p1.rows.length} 条`);
  check('默认：四类评论全部可见', p1.rows.every((r) => r.shown), JSON.stringify(p1.rows.map((r) => r.shown)));
  check('捞鱼模式：鱼有鱼叉', by(p1.rows, '2001').btn && by(p1.rows, '2001').hasSvg, JSON.stringify(by(p1.rows, '2001')));
  check('捞鱼模式：鱼有分数牌', !!by(p1.rows, '2001').badge, by(p1.rows, '2001').badge);
  check('捞鱼模式：真人没有按钮', by(p1.rows, '2002').btn === false, JSON.stringify(by(p1.rows, '2002')));
  check('捞鱼模式：提问者没有按钮', by(p1.rows, '2003').btn === false, JSON.stringify(by(p1.rows, '2003')));
  check('捞鱼模式：鱼的楼中楼有鱼叉', by(p1.rows, '2004').btn === true, JSON.stringify(by(p1.rows, '2004')));
  check('战况条：认出 2 条鱼', !!p1.bar && /已认出 2 条鱼/.test(p1.bar), p1.bar);
  check('点鱼叉走完入口定位', p1.clickState === 'fail', `state=${p1.clickState}`);

  check('原版：四条评论都有按钮', p2.rows.filter((r) => r.btn).length === 4, JSON.stringify(p2.rows.map((r) => r.btn)));
  check('原版：按钮文字是「举报」', by(p2.rows, '2002').btnText === '举报', by(p2.rows, '2002').btnText);
  check('原版：不再是鱼叉图标', by(p2.rows, '2001').hasSvg === false, `hasSvg=${by(p2.rows, '2001').hasSvg}`);
  check('原版：没有分数牌', by(p2.rows, '2001').badge === '', by(p2.rows, '2001').badge);

  check('内嵌渔网：鱼可见', by(p3.rows, '2001').shown === true, JSON.stringify(by(p3.rows, '2001')));
  check('内嵌渔网：真人被屏蔽', by(p3.rows, '2002').shown === false, JSON.stringify(by(p3.rows, '2002')));
  check('内嵌渔网：空线程收起', by(p3.rows, '2002').boxShown === false, `boxShown=${by(p3.rows, '2002').boxShown}`);
  check('内嵌渔网：鱼回复保留', by(p3.rows, '2004').shown === true, JSON.stringify(by(p3.rows, '2004')));
  check('内嵌渔网：混编线程保留', by(p3.rows, '2003').boxShown === true, `boxShown=${by(p3.rows, '2003').boxShown}`);
  check('内嵌渔网：战况条文案', !!p3.bar && /渔网 · 已捞 2 条/.test(p3.bar), p3.bar);

  check('弹窗渔网：已打开', p4.open === true, `open=${p4.open}`);
  check('弹窗渔网：两条鱼', p4.panelRows === 2, `rows=${p4.panelRows}`);
  check('弹窗渔网：列出了鱼的昵称', p4.names.join(',').includes('小蓝的大肥鱼'), p4.names.join(','));
  check('弹窗渔网：不改评论区', p4.comments === 4, `shown=${p4.comments}`);
  check('弹窗行内按钮写着「举报」', p4.forkText === '举报', `text=${p4.forkText}`);
  check('弹窗开着时战况条写「收起渔网」', p4.barBtn === '收起渔网', `text=${p4.barBtn}`);
  check('点「关闭」真的能关掉（hidden + display）', p4.afterHidden === true && p4.afterDisplay === 'none', `hidden=${p4.afterHidden} display=${p4.afterDisplay}`);
  check('战况条只有一个按钮，写着「打开渔网」', p1.barBtns === 1 && p1.barBtn === '打开渔网', `n=${p1.barBtns} text=${p1.barBtn}`);

  console.log('');
  for (const r of res) console.log((r.pass ? '  PASS  ' : '  FAIL  ') + r.name + (r.pass ? '' : '   << ' + r.extra));
  const bad = res.filter((r) => !r.pass).length;
  console.log(`\n${res.length - bad}/${res.length} 通过`);
  process.exitCode = bad ? 1 : 0;
} catch (e) {
  console.error('测试异常:', e.message);
  process.exitCode = 1;
} finally {
  try { chrome && chrome.kill(); } catch (_) {}
  try { server.close(); } catch (_) {}
}

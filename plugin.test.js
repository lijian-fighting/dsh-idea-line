import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { apply, createHandler, resolveTarget } from './index.js';

const fakeFs = { realpath: async path => path, stat: async () => ({ isFile: () => true }) };
// DSH 0.2.2-rc.2 起路由准入由 webServer 的 `auth` 声明完成，handler 收到第三个参数 Peer；
// `connection.requestRejection()` 已不存在。测试用一个非空对象当「已准入」。
const ADMITTED = { id: 'peer-test' };
const ctx = { sessions: { get: () => undefined },
  sessionPersistence: { stat: async () => ({ header: { cwd: 'C:\\repo' } }) },
  subprocess: { resolveExecutable: async () => 'C:\\Program Files\\JetBrains\\idea64.exe' } };
const body = { sessionId: 'session-test', path: 'src/a b.java', line: 128 };
async function call(handler, value = body, headers = {}, method = 'POST', peer = ADMITTED) {
  const req = { method, headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-dsh-idea-line': '1', ...headers },
    socket: { remoteAddress: '127.0.0.1' }, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(value)); } };
  const res = { setHeader() {}, end(text) { this.value = JSON.parse(text); } };
  await handler(req, res, peer);
  return res;
}

test('authenticated action launches fixed IDEA executable with exact file and line argv', async () => {
  const calls = [];
  const handler = createHandler(ctx, { platform: 'win32', fs: fakeFs, open: async (...args) => calls.push(args) });
  assert.equal((await call(handler, body, { 'sec-fetch-site': undefined })).statusCode, 200);
  assert.deepEqual(calls, [['C:\\Program Files\\JetBrains\\idea64.exe', ['--line', '128', 'C:\\repo\\src\\a b.java']]]);
});

test('a known session with no working directory can open an unregistered absolute source reference', async () => {
  const calls = [];
  const handler = createHandler({ ...ctx, sessions: { get: () => ({ header: {} }) } },
    { platform: 'win32', fs: fakeFs, open: async (_, args) => calls.push(args) });
  assert.equal((await call(handler, { ...body, path: 'D:/java-project/src/Main.java' })).statusCode, 200);
  assert.equal((await call(handler, { ...body, path: 'src/Main.java' })).statusCode, 400);
  assert.deepEqual(calls, [['--line', '128', 'D:\\java-project\\src\\Main.java']]);
});

test('rejects unauthorized, cross-site, non-POST, invalid line, UNC, ADS and out-of-workspace targets', async () => {
  let opened = 0;
  const deps = { platform: 'win32', fs: fakeFs, open: async () => { opened++; } };
  const handler = createHandler(ctx, deps);
  // 未经载体准入（handler 收不到 Peer）=> 401，且不得启动进程。
  assert.equal((await call(handler, body, {}, 'POST', null)).statusCode, 401);
  assert.equal((await call(handler, body, { 'sec-fetch-site': 'cross-site' })).statusCode, 403);
  assert.equal((await call(handler, body, { 'x-dsh-idea-line': undefined })).statusCode, 403);
  assert.equal((await call(handler, body, {}, 'GET')).statusCode, 405);
  for (const line of [0, '1', -1, 1.5]) assert.equal((await call(handler, { ...body, line })).statusCode, 400);
  for (const path of ['\\\\server\\foo.java', 'a.java:stream', 'NUL.txt', 'D:foo.java']) assert.equal((await call(handler, { ...body, path })).statusCode, 400);
  assert.equal((await call(handler, { ...body, path: '..\\elsewhere.java' })).statusCode, 403);
  await assert.rejects(resolveTarget('C:\\repo', 'alias.java', { ...fakeFs,
    realpath: async path => path.endsWith('alias.java') ? 'C:\\outside.java' : path }), /工作区之外/);
  assert.equal(opened, 0);
});

test('registers the route as auth-required so the carrier admits the peer', async () => {
  let route;
  const routeCtx = {
    effect: fn => fn(),
    webServer: { register(spec) { route = spec; return () => {}; } },
    sessions: { get: () => undefined },
    sessionPersistence: { stat: async () => undefined },
    subprocess: { resolveExecutable: async () => undefined },
  };
  apply(routeCtx);
  assert.deepEqual({ kind: route.kind, path: route.path, auth: route.auth },
    { kind: 'exact', path: '/local-idea-line/open', auth: 'required' });
  assert.equal(typeof route.handler, 'function');
});

test('client contributes only line-bearing file actions and does not launch until chosen', async () => {
  let plugin, contribution;
  const calls = [];
  runInNewContext(await readFile(new URL('./client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load: mod => { plugin = mod.factory(); } } }, AbortSignal,
    fetch: async (url, opts) => { calls.push([url, JSON.parse(opts.body)]); return { ok: true, json: async () => ({ ok: true }) }; },
  });
  plugin.apply({ effect: fn => fn(), locale: { register() {}, bind: () => key => key }, contextMenus: {
    register(spec) { contribution = spec; }, notify() {},
  } });
  assert.equal(contribution.target, 'file');
  assert.equal(contribution.resolve({ ...body, line: undefined }).length, 0);
  const [action] = contribution.resolve(body);
  assert.equal(calls.length, 0);
  await action.run();
  assert.deepEqual(calls, [['/local-idea-line/open', body]]);
});

test('client paints the menu item with the IDEA glyph from the contextMenu.icon slot', async () => {
  let plugin, iconKey, Icon, contribution;
  const react = { createElement: (type, props, ...children) => ({ type, props, children }) };
  const require = id => { if (id === 'react') return react; throw new Error('unexpected require: ' + id); };
  runInNewContext(await readFile(new URL('./client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load: mod => { plugin = mod.factory(require); } } }, AbortSignal,
    fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
  });
  plugin.apply({ effect: fn => fn(), locale: { register() {}, bind: () => key => key },
    slots: {
      inject: (name, callback) => { callback(); return () => {}; },
      register: (spec, component) => { assert.equal(spec.name, 'contextMenu.icon'); iconKey = spec.key; Icon = component; return () => {}; },
    },
    contextMenus: { register(spec) { contribution = spec; }, notify() {} } });
  assert.equal(iconKey, 'idea-line.open');
  const rendered = Icon();
  assert.equal(rendered.type, 'span');
  const html = rendered.props.dangerouslySetInnerHTML.__html;
  assert.match(html, /^<svg[^>]*width="16" height="16"[^>]*viewBox="0 0 64 64"/);
  assert.match(html, /id="dsh-idea-line-gradient-0"/);
  assert.match(html, /id="dsh-idea-line-gradient-1"/);
  assert.match(html, /id="dsh-idea-line-clip"/);
  assert.equal(contribution.resolve(body)[0].icon.key, 'idea-line.open');
});

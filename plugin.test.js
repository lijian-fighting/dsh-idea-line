import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createHandler, resolveTarget } from './index.js';

const fakeFs = { realpath: async path => path, stat: async () => ({ isFile: () => true }) };
const ctx = { connection: { requestRejection: () => undefined }, sessions: { get: () => undefined },
  sessionPersistence: { stat: async () => ({ header: { cwd: 'C:\\repo' } }) },
  subprocess: { resolveExecutable: async () => 'C:\\Program Files\\JetBrains\\idea64.exe' } };
const body = { sessionId: 'session-test', path: 'src/a b.java', line: 128 };
async function call(handler, value = body, headers = {}, method = 'POST') {
  const req = { method, headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-dsh-idea-line': '1', ...headers },
    socket: { remoteAddress: '127.0.0.1' }, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(value)); } };
  const res = { setHeader() {}, end(text) { this.value = JSON.parse(text); } };
  await handler(req, res);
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
  assert.equal((await call(createHandler({ ...ctx, connection: { requestRejection: () => 401 } }, deps))).statusCode, 401);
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

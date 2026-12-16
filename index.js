import { spawn } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { win32 as p } from 'node:path';

// DSH 0.2.2-rc.2 起，路由准入改由 webServer 的 `auth` 声明完成，handler 直接收到已准入的 Peer
// （第三参数）；`connection.requestRejection()` 已从宿主移除，`connection` 因此不再需要注入。
export const inject = ['webServer', 'sessions', 'sessionPersistence', 'subprocess'];
const route = '/local-idea-line/open';

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const drivePath = /^[a-z]:[\\/]/i;
const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
function validPath(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 &&
    !/^[\\/]/.test(value) && !/[\x00-\x1f<>"|?*:]/.test(value.replace(/^[a-z]:[\\/]/i, '')) &&
    value.split(/[\\/]+/).every(s => !reserved.test(s) && (s === '.' || s === '..' || !/[ .]$/.test(s)));
}

function contained(root, file) {
  const relative = p.relative(root, file);
  return !!relative && relative !== '..' && !relative.startsWith('..\\') && !p.isAbsolute(relative);
}

export async function resolveTarget(root, path, fs = { realpath, stat }) {
  if (!drivePath.test(root ?? '') || !validPath(root) || !validPath(path)) {
    throw new RequestError(400, '只支持工作区内的本地 Windows 文件。');
  }
  const candidate = p.resolve(root, path);
  if (!contained(root, candidate)) throw new RequestError(403, '文件不在当前会话的工作区内。');
  try {
    const [base, file] = await Promise.all([fs.realpath(root), fs.realpath(candidate)]);
    if (!drivePath.test(file) || !validPath(file) || !contained(base, file)) {
      throw new RequestError(403, '文件链接指向工作区之外。');
    }
    if (!(await fs.stat(file)).isFile()) throw new RequestError(400, '目标不是普通文件。');
    return file;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(404, '文件不存在或不可访问。');
  }
}

async function resolveSessionTarget(cwd, path, fs = { realpath, stat }) {
  if (!drivePath.test(path)) {
    if (!cwd) throw new RequestError(400, '会话没有工作目录，请引用文件的绝对路径。');
    return resolveTarget(cwd, path, fs);
  }
  try {
    const file = await fs.realpath(p.normalize(path));
    if (!drivePath.test(file) || !validPath(file)) throw new RequestError(403, '只支持本机盘符路径。');
    if (!(await fs.stat(file)).isFile()) throw new RequestError(400, '目标不是普通文件。');
    return file;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(404, '文件不存在或不可访问。');
  }
}

function launch(executable, args) {
  // Launch directly, never through a shell. Only inherit variables needed by desktop apps.
  const allow = /^(?:systemroot|windir|systemdrive|userprofile|appdata|localappdata|programdata|programfiles(?:\(x86\))?|commonprogramfiles(?:\(x86\))?|temp|tmp|path|pathext|homedrive|homepath|username|userdomain|comspec|os|sessionname|public)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allow.test(key)));
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: 'ignore', shell: false, env });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

export function createHandler(ctx, { platform = process.platform, open = launch, fs } = {}) {
  return async (req, res, peer) => {
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    const send = (status, payload) => { res.statusCode = status; res.end(JSON.stringify(payload)); };
    try {
      // 准入已由载体按 `auth: 'required'` 完成，并把 Peer 交给 handler；这里只确认它确实到过。
      if (!peer) throw new RequestError(401, '请求未获授权。');
      if (req.method !== 'POST') { res.setHeader('allow', 'POST'); throw new RequestError(405, '只接受 POST。'); }
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
        throw new RequestError(403, 'IDEA 跳转只接受本机连接。');
      }
      // Desktop's embedded transport need not forward Chromium Fetch Metadata.
      // Keep DSH's authentication/Host/Origin fence and a non-simple header;
      // this route does not grant cross-origin preflight access.
      const site = req.headers['sec-fetch-site'];
      if ((site !== undefined && site !== 'same-origin' && site !== 'none') || req.headers['x-dsh-idea-line'] !== '1') {
        throw new RequestError(403, 'IDEA 跳转需要从 DSH 文件菜单发起。');
      }
      if (platform !== 'win32') throw new RequestError(501, '这一版仅支持 Windows。');
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new RequestError(415, '需要 JSON 请求。');
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        if ((size += chunk.length) > 16384) { req.resume(); throw new RequestError(413, '请求过大。'); }
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new RequestError(400, '无效的 JSON 请求。'); }
      const { sessionId, path, line } = body ?? {};
      if (typeof sessionId !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(sessionId) ||
          !validPath(path) || !Number.isSafeInteger(line) || line < 1 || line > 2147483647) {
        throw new RequestError(400, '缺少有效的会话、路径或行号。');
      }
      const header = ctx.sessions.get(sessionId)?.header ?? (await ctx.sessionPersistence.stat(sessionId))?.header;
      if (!header) throw new RequestError(404, '没有找到这个会话。');
      const file = await resolveSessionTarget(header.cwd, path, fs);
      let executable;
      try { executable = await ctx.subprocess.resolveExecutable('idea64.exe'); } catch { /* absent from PATH */ }
      if (typeof executable !== 'string' || !drivePath.test(executable) || p.basename(executable).toLowerCase() !== 'idea64.exe') {
        throw new RequestError(404, '找不到 idea64.exe，请确认它在 DSH 进程的 PATH 中。');
      }
      await open(executable, ['--line', String(line), file]);
      send(200, { ok: true });
    } catch (error) {
      if (error instanceof RequestError) return send(error.status, { error: error.message });
      send(500, { error: '无法启动 IntelliJ IDEA。' });
    }
  };
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: route, auth: 'required', handler: createHandler(ctx) }), 'IDEA: open source line');
}

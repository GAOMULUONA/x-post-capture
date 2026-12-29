   
                                      
  
                                                  
                                                    
                                                                                      
                                                                                       
                                                                                     
                                                                                       
                                                           
                                                                                   
                                                                              
  
                                                                                   
                                                                           
                                                                              
                                                                               
                                                                          
                                                                          
                                   
   
import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { errorMessage, firstLine } from './util.mjs';

const MAX_BODY_BYTES = 32 * 1024 * 1024;
const EXTENSION_ORIGIN_RE = /^(?:chrome|edge)-extension:\/\/[A-Za-z0-9._-]+$/i;
const ROUTES = Object.freeze({
  '/ping': 'GET',
  '/choose-folder': 'POST',
  '/screenshot': 'POST',
  '/images': 'POST',
  '/media': 'POST',
  '/hls': 'POST',
  '/gif': 'POST',
  '/zip': 'POST',
  '/inspect': 'POST',
  '/write': 'POST',
});

export class HttpError extends Error {
  constructor(status, message, { closeConnection = false } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.closeConnection = closeConnection;
  }
}

   
                                                                               
                                                                               
                     
   
export function createSerialQueue() {
  let tail = Promise.resolve();
  let active = 0;
  let waiting = 0;

  function enqueue(task) {
    waiting += 1;
    const run = tail.then(async () => {
      waiting -= 1;
      active += 1;
      try {
        return await task();
      } finally {
        active -= 1;
      }
    });
                                                                                      
    tail = run.then(() => undefined, () => undefined);
    return run;
  }

  return {
    enqueue,
    drain: () => tail,
    get depth() {
      return active + waiting;
    },
  };
}

function parsePathname(rawUrl) {
  try {
    return new URL(String(rawUrl || '/'), 'http://127.0.0.1').pathname;
  } catch {
    return '';
  }
}

function applyCorsHeaders(res, origin) {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-XPC-Token');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Access-Control-Max-Age', '600');
}

function contentLengthExceeds(req, limit) {
  const raw = req.headers['content-length'];
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const n = Number(raw);
  return Number.isFinite(n) && n > limit;
}

async function readBodyLimited(req, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) {
      throw new HttpError(413, `请求体过大（上限 ${Math.floor(limit / 1024 / 1024)}MB）`, { closeConnection: true });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

async function readJsonBody(req) {
  const contentType = req.headers['content-type'];
  const typeText = Array.isArray(contentType) ? contentType[0] : contentType;
  if (typeof typeText !== 'string' || !/^application\/json(?:\s*;|$)/i.test(typeText.trim())) {
    req.resume();                                                               
    throw new HttpError(415, 'Content-Type 必须为 application/json', { closeConnection: true });
  }
  if (contentLengthExceeds(req, MAX_BODY_BYTES)) {
    req.resume();
    throw new HttpError(413, `请求体过大（上限 ${Math.floor(MAX_BODY_BYTES / 1024 / 1024)}MB）`, { closeConnection: true });
  }
  const raw = await readBodyLimited(req, MAX_BODY_BYTES);
  const text = raw.toString('utf8').replace(/^\uFEFF/, '');
  if (!text.trim()) throw new HttpError(400, '请求体不能为空');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new HttpError(400, `请求体不是有效的 JSON：${firstLine(errorMessage(err), 120)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, '请求体必须是 JSON 对象');
  }
  return parsed;
}

function sendJson(res, status, payload, { closeConnection = false } = {}) {
  if (res.writableEnded || res.destroyed) return;
  let body;
  try {
    body = JSON.stringify(payload);
  } catch {
    status = 500;
    body = JSON.stringify({ ok: false, error: 'Helper 无法序列化响应' });
  }
  if (body === undefined) body = 'null';
  try {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (closeConnection) res.setHeader('Connection', 'close');
    res.setHeader('Content-Length', Buffer.byteLength(body));
    res.end(body);
  } catch {
    try {
      res.destroy();
    } catch {
                  
    }
  }
}

function tokenMatches(provided, expected) {
  if (typeof provided !== 'string') return false;
  const a = createHash('sha256').update(provided, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

   
                       
                                                                                                
                                                                 
                                                                                                                                                                                  
                                                            
                                                        
                                                                         
   
export function createHelperServer({ config, queue, handlers, logger, getPing }) {
  const server = http.createServer(async (req, res) => {
    const started = Date.now();
    const method = String(req.method || '').toUpperCase();
    let pathname = parsePathname(req.url);
    let logged = false;

    const logAccess = (aborted) => {
      if (logged) return;
      logged = true;
      if (method === 'OPTIONS') return;
      logger.info(`${method} ${pathname || '?'} → ${res.statusCode}${aborted ? '（连接已断开）' : ''} (${Date.now() - started}ms)`);
    };
    res.once('finish', () => logAccess(false));
    res.once('close', () => {
      if (!res.writableFinished) logAccess(true);
    });

    try {
                                                                                     
      const originHeader = req.headers.origin;
      const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
      let originKind = 'none';
      if (typeof origin === 'string' && origin !== '') {
        originKind = EXTENSION_ORIGIN_RE.test(origin) ? 'extension' : 'forbidden';
      }
      if (originKind === 'extension') applyCorsHeaders(res, origin);

                                                                                    
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : config.port;
      const hostHeader = String(req.headers.host || '').trim().toLowerCase();
      const hostOk = hostHeader === `127.0.0.1:${port}` || hostHeader === `localhost:${port}`;
      if (!hostOk) {
        logger.warn(`拒绝请求：Host=${hostHeader || '(缺失)'}（只接受 127.0.0.1:${port} 或 localhost:${port}）`);
        sendJson(res, 403, {
          ok: false,
          error: `Host 不被允许：仅接受 127.0.0.1:${port} 或 localhost:${port}`,
        });
        return;
      }

                                                                                      
      if (originKind === 'forbidden') {
        logger.warn(`拒绝请求：Origin=${origin.slice(0, 100)}（不是 chrome-extension:// 或 edge-extension://）`);
        sendJson(res, 403, { ok: false, error: '已拒绝来自网页页面的请求（Origin 不被允许）' });
        return;
      }

                                                                                     
      if (method === 'OPTIONS') {
        res.statusCode = 204;
        res.setHeader('Allow', 'GET, POST, OPTIONS');
        res.end();
        return;
      }

                                                                                     
      if (config.token) {
        const provided = req.headers['x-xpc-token'];
        if (!tokenMatches(provided, config.token)) {
          sendJson(res, 401, { ok: false, error: 'unauthorized' });
          logger.warn('鉴权失败：X-XPC-Token 缺失或不匹配');
          return;
        }
      }

                                                                                     
      const expectedMethod = ROUTES[pathname];
      if (!expectedMethod) {
        sendJson(res, 404, { ok: false, error: `接口不存在：${pathname.slice(0, 120)}` });
        return;
      }
      if (method !== expectedMethod) {
        res.setHeader('Allow', 'GET, POST, OPTIONS');
        sendJson(res, 405, { ok: false, error: `${pathname} 只支持 ${expectedMethod} 请求` });
        return;
      }

      if (pathname === '/ping') {
        const payload = await getPing();
        sendJson(res, 200, payload && typeof payload === 'object' ? payload : { ok: true });
        return;
      }

                                                                                     
                                                                                
                                                                                  
      if (pathname === '/choose-folder') {
        req.resume();                                       
        const choose = handlers.chooseFolder;
        if (typeof choose !== 'function') {
          sendJson(res, 500, { ok: false, error: 'Helper 内部错误：目录选择接口尚未注册处理函数' });
          return;
        }
        let result;
        try {
          result = await choose();
        } catch (err) {
          logger.error(`目录选择内部错误：${errorMessage(err)}${err && err.stack ? `\n${err.stack}` : ''}`);
          result = { ok: false, error: `Helper 内部错误：${errorMessage(err)}` };
        }
        if (result == null) result = { ok: false, error: 'Helper 未返回结果' };
        sendJson(res, 200, result);
        return;
      }

                                                                                      
      const jobName = pathname.slice(1);
      const handler = handlers[jobName];
      if (typeof handler !== 'function') {
        sendJson(res, 500, { ok: false, error: 'Helper 内部错误：该接口尚未注册处理函数' });
        return;
      }
      const body = await readJsonBody(req);
      const queuedAt = Date.now();
      const run = queue.enqueue(async () => {
        const waitedMs = Date.now() - queuedAt;
        logger.info(`开始作业 ${jobName}（排队 ${waitedMs}ms）`);
        try {
          return await handler(body);
        } catch (err) {
          logger.error(`作业 ${jobName} 内部错误：${errorMessage(err)}${err && err.stack ? `\n${err.stack}` : ''}`);
          return { ok: false, error: `Helper 内部错误：${errorMessage(err)}` };
        }
      });

      let result;
      try {
        result = await run;
      } catch (err) {
        logger.error(`作业 ${jobName} 队列异常：${errorMessage(err)}${err && err.stack ? `\n${err.stack}` : ''}`);
        sendJson(res, 500, { ok: false, error: 'Helper 队列内部错误' });
        return;
      }
      if (result == null) result = { ok: false, error: 'Helper 未返回结果' };
      sendJson(res, 200, result);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { ok: false, error: err.message }, { closeConnection: err.closeConnection });
      } else {
        logger.error(`HTTP 处理异常：${errorMessage(err)}${err && err.stack ? `\n${err.stack}` : ''}`);
        sendJson(res, 500, { ok: false, error: 'Helper HTTP 处理异常，请查看日志' });
      }
    }
  });

                                                                                
                                                                                
                                                                   
  try {
    server.requireHostHeader = false;
  } catch {
                  
  }

  server.on('clientError', (err, socket) => {
    if (socket && socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    }
  });

  return server;
}

   
                                                                          
                                                                      
  
                                     
                                                                                
                                                                            
                                        
                                                                                 
                                                                        
                                                                               
                                                                              
                                                                                
                                                                
                                                                              
                                                                               
                                                                               
                                          
  
                                                                               
                                                                             
                                                                       
                                                                              
                                                                          
                                                                         
                                                                   
   
import fs from 'node:fs';
import path from 'node:path';
import {
  PathValidationError,
  validateFolder,
  resolveInsideRoot,
  friendlyFsError,
} from './paths.mjs';
import { JobError, errorMessage, firstLine, isPlainObject, looksLikeBrowserGone } from './util.mjs';

                                                                          
const MEDIA_FETCH_TIMEOUT_MS = 240000;
const MEDIA_JOB_BUDGET_MS = 240000;
const MEDIA_MAX_BYTES = 300 * 1024 * 1024;
const MEDIA_FALLBACK_MAX_BYTES = 80 * 1024 * 1024;
const MAX_MEDIA = 20;
const MAX_VARIANTS = 12;
const FLUSH_BYTES = 1024 * 1024;
const SETUP_URL = 'https://x.com/robots.txt';
const SETUP_TIMEOUT_MS = 20000;
const ALLOWED_MEDIA_HOSTS = new Set(['video.twimg.com', 'video-s.twimg.com']);
const ALLOWED_SETUP_HOST = 'x.com';

                                                                          
function checkMediaUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return { error: '缺少视频 URL' };
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: '视频 URL 无效' };
  }
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== 'https:'
    || !ALLOWED_MEDIA_HOSTS.has(host)
    || (url.port && url.port !== '443')
    || url.username
    || url.password
  ) {
    return { error: `只允许 https://video.twimg.com/ 或 https://video-s.twimg.com/ 的视频 URL（拒绝：${firstLine(raw, 140)}）` };
  }
  if (!/\.mp4$/i.test(url.pathname)) {
    return { error: `只允许 .mp4 视频（拒绝：${firstLine(raw, 140)}）` };
  }
  url.hash = '';
  return { url: url.href };
}

function resolutionScore(url) {
  try {
    const match = new URL(url).pathname.match(/\/(\d{2,5})x(\d{2,5})\//);
    return match ? Number(match[1]) * Number(match[2]) : 0;
  } catch {
    return 0;
  }
}

function normalizeIndex(item, position) {
  const raw = item && typeof item === 'object' ? Number(item.index) : Number.NaN;
  return Number.isInteger(raw) && raw > 0 && raw <= 999999999 ? raw : position + 1;
}

function normalizeType(item) {
  return item && typeof item === 'object' && item.type === 'gif' ? 'gif' : 'video';
}

   
                                                                             
                                                                               
                                                                               
                                                                              
   
function buildCandidates(item) {
  const errors = [];
  const byUrl = new Map();
  const variants = Array.isArray(item.variants) ? item.variants.slice(0, 24) : [];
  for (const variant of variants) {
    if (!isPlainObject(variant)) continue;
    const rawUrl = typeof variant.url === 'string' ? variant.url.trim() : '';
    if (!rawUrl) continue;
    const checked = checkMediaUrl(rawUrl);
    if (checked.error) {
      errors.push(checked.error);
      continue;
    }
    const rawBitrate = Number(variant.bitrate);
    const bitrate = Number.isFinite(rawBitrate) && rawBitrate > 0 ? Math.round(rawBitrate) : 0;
    const existing = byUrl.get(checked.url);
    if (!existing || bitrate > existing.bitrate) byUrl.set(checked.url, { url: checked.url, bitrate });
  }
  const candidates = [...byUrl.values()]
    .sort((a, b) => (
      (b.bitrate - a.bitrate)
      || (resolutionScore(b.url) - resolutionScore(a.url))
      || a.url.localeCompare(b.url)
    ))
    .slice(0, MAX_VARIANTS);
  return { candidates, errors };
}

function validateMediaRequest(body) {
  if (!isPlainObject(body)) throw new JobError('请求体必须是 JSON 对象。');
  let folder;
  try {
    folder = validateFolder(body.folder);
  } catch (err) {
    if (err instanceof PathValidationError) throw new JobError(err.message);
    throw err;
  }
  if (!Array.isArray(body.media)) throw new JobError('media 必须是数组。');
  if (body.media.length > MAX_MEDIA) throw new JobError(`media 数量过多（最多 ${MAX_MEDIA} 个）。`);
  return { folder, media: body.media };
}

                                                                        
                                                                         
                                                                        

function splitUniqueName(basename) {
  const dot = basename.lastIndexOf('.');
  if (dot <= 0) return { stem: basename, ext: '' };
  return { stem: basename.slice(0, dot), ext: basename.slice(dot) };
}

   
                                                                            
                                                                               
                                                                             
                                   
   
async function openTempFile(dirAbs, type, index) {
  const name = `.xpc-media-${type}_${index}-${randomToken()}.part`;
  const absPath = path.join(dirAbs, name);
  const handle = await fs.promises.open(absPath, 'wx');
  return { absPath, handle, closed: false };
}

   
                                                                          
                                                                                
                                                            
   
async function finalizeTempFile(dirAbs, tempAbs, basename) {
  if (typeof basename !== 'string' || !basename || basename === '.' || basename === '..' || path.basename(basename) !== basename) {
    throw new Error('写入文件名无效。');
  }
  const { stem, ext } = splitUniqueName(basename);
  for (let n = 0; n < 5000; n += 1) {
    const name = n === 0 ? basename : `${stem} (${n})${ext}`;
    const target = path.join(dirAbs, name);
    let placeholder;
    try {
      placeholder = await fs.promises.open(target, 'wx');
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      throw err;
    }
    try {
      await placeholder.close();
      await fs.promises.rename(tempAbs, target);
      return { basename: name, absPath: target };
    } catch (err) {
      try { await fs.promises.unlink(target); } catch {              }
      throw err;
    }
  }
  throw new Error(`同名文件过多，无法为 ${basename} 生成唯一文件名。`);
}

async function writeAll(handle, buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, null);
    if (!bytesWritten) throw new Error('写入文件失败（写入 0 字节）');
    offset += bytesWritten;
  }
  return offset;
}

                                                                        
                                                                         
                                                                        

function timeoutError() {
  const err = new Error('下载超时');
  err.name = 'TimeoutError';
  return err;
}

async function withTimeoutReject(promise, ms) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(timeoutError()), Math.max(1, Number(ms) || 0));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function randomToken() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

   
                                                                         
                                                                           
                                                                              
   
async function installRouteGuard(page) {
  await page.route('**/*', async (route) => {
    try {
      const url = new URL(route.request().url());
      const host = url.hostname.toLowerCase();
      if (url.protocol === 'https:' && (ALLOWED_MEDIA_HOSTS.has(host) || host === ALLOWED_SETUP_HOST)) {
        await route.continue();
        return;
      }
      await route.abort('blockedbyclient');
    } catch {
      try { await route.abort('failed'); } catch {                                }
    }
  });
}

async function createMediaPage(context, logger) {
  let page = null;
  try {
    page = await context.newPage();
    try {
      page.setDefaultTimeout(MEDIA_FETCH_TIMEOUT_MS);
      page.setDefaultNavigationTimeout(MEDIA_FETCH_TIMEOUT_MS);
    } catch {
                    
    }
    await installRouteGuard(page);
                                                                              
                                                                            
                                                                     
    try {
      await page.goto(SETUP_URL, { waitUntil: 'domcontentloaded', timeout: SETUP_TIMEOUT_MS });
    } catch (err) {
      if (looksLikeBrowserGone(err)) throw err;
      logger.warn(`视频/GIF 媒体页初始化未完成（将继续尝试空白页请求）：${firstLine(errorMessage(err), 180)}`);
      try { await page.goto('about:blank', { timeout: 5000 }); } catch {                   }
    }
    return page;
  } catch (err) {
    if (page) {
      try { await page.close(); } catch {              }
    }
    throw err;
  }
}

   
                                                                            
                                                                               
                                                                        
   
async function fetchMediaViaBrowserFetch(page, candidate, { timeoutMs, maxBytes, handle, progress }) {
  const bindingName = `__xpcMediaChunk_${randomToken()}`;
  let stopped = false;
  let writeError = null;

  const onChunk = async (base64) => {
    if (stopped) throw new Error('下载已停止');
    const chunk = Buffer.from(typeof base64 === 'string' ? base64 : '', 'base64');
    if (!chunk.length) return;
    progress.received += chunk.length;
    if (progress.received > maxBytes) {
      stopped = true;
      const err = new Error(`视频超过 ${Math.round(maxBytes / 1048576)}MB，已停止`);
      err.name = 'SizeLimitError';
      writeError = err;
      throw err;
    }
    try {
      await writeAll(handle, chunk);
    } catch (err) {
      stopped = true;
      writeError = err;
      throw err;
    }
  };

  await page.exposeFunction(bindingName, onChunk);
                                                                          
                                                                         
  const seenResponses = [];
  const onResponse = (res) => {
    try { seenResponses.push(res); } catch {              }
  };
  page.on('response', onResponse);
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      stopped = true;
      reject(timeoutError());
    }, Math.max(1, timeoutMs));
  });

  const evalPromise = page.evaluate(async ({ url, binding, maxBytes: limit, flushBytes }) => {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      error.name = 'HttpError';
      throw error;
    }
    const rawType = response.headers.get('content-type') || '';
    const mime = rawType.split(';')[0].trim().toLowerCase();
    if (mime !== 'video/mp4') throw new Error(`返回的不是 MP4（Content-Type: ${mime || '未知'}）`);
    const lengthHeader = response.headers.get('content-length');
    if (lengthHeader && Number(lengthHeader) > limit) {
      try { await response.body?.cancel?.(); } catch {              }
      throw new Error(`视频超过 ${Math.round(limit / 1048576)}MB，已停止`);
    }
    if (!response.body) throw new Error('视频响应没有正文');
    const reader = response.body.getReader();
    const pending = [];
    let pendingBytes = 0;
    let total = 0;

    const flush = async () => {
      if (!pendingBytes) return;
      const merged = new Uint8Array(pendingBytes);
      let offset = 0;
      for (const chunk of pending) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      pending.length = 0;
      pendingBytes = 0;
      let binary = '';
      const step = 0x8000;
      for (let i = 0; i < merged.length; i += step) {
        binary += String.fromCharCode.apply(null, merged.subarray(i, i + step));
      }
      await window[binding](btoa(binary));
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.byteLength) continue;
        total += value.byteLength;
        if (total > limit) {
          try { await reader.cancel(); } catch {              }
          throw new Error(`视频超过 ${Math.round(limit / 1048576)}MB，已停止`);
        }
        pending.push(value);
        pendingBytes += value.byteLength;
        if (pendingBytes >= flushBytes) await flush();
      }
      await flush();
    } finally {
      try { reader.releaseLock(); } catch {              }
    }
    return { finalUrl: response.url, mime, total, redirected: response.redirected };
  }, { url: candidate.url, binding: bindingName, maxBytes, flushBytes: FLUSH_BYTES });
                                                                           
                                          
  evalPromise.catch(() => {});

  let result;
  try {
    result = await Promise.race([evalPromise, timeoutPromise]);
  } catch (err) {
    stopped = true;
    if (writeError) throw writeError;
    if (err && err.name === 'TimeoutError') throw err;
    if (err && err.name === 'SizeLimitError') throw err;
    const message = errorMessage(err);
    if (/视频超过 \d+MB/.test(message)) {
      const limitError = new Error(message);
      limitError.name = 'SizeLimitError';
      throw limitError;
    }
    throw new Error(`浏览器取流失败：${firstLine(message, 180)}`);
  } finally {
    clearTimeout(timer);
    stopped = true;
    try { page.off('response', onResponse); } catch {              }
  }

  if (!result || typeof result !== 'object') throw new Error('浏览器取流没有返回结果');
  for (const res of seenResponses) {
    try {
      const chain = [];
      let req = res.request();
      while (req) {
        chain.push(req.url());
        req = req.redirectedFrom();
      }
      if (!chain.includes(candidate.url)) continue;
      for (const url of chain) {
        if (checkMediaUrl(url).error) throw new Error('视频被重定向到不允许的地址，已拒绝');
      }
    } catch (err) {
      if (err && err.message === '视频被重定向到不允许的地址，已拒绝') throw err;
                                                                        
    }
  }
  const checkedFinal = checkMediaUrl(result.finalUrl || candidate.url);
  if (checkedFinal.error) throw new Error('视频被重定向到不允许的地址，已拒绝');
  if (!progress.received) throw new Error('视频内容为空');
  if (Number.isFinite(Number(result.total)) && Number(result.total) !== progress.received) {
    throw new Error('视频写入字节数与响应不一致');
  }
  if (progress.received > maxBytes) throw new Error(`视频超过 ${Math.round(maxBytes / 1048576)}MB，已停止`);
  return {
    bytes: progress.received,
    finalUrl: result.finalUrl || candidate.url,
    mime: result.mime || 'video/mp4',
    transport: 'browser',
  };
}

   
                                                                             
                                                                               
                                                                           
                                                                             
   
async function fetchMediaViaNavigation(page, candidate, { timeoutMs, maxBytes }) {
  const checked = checkMediaUrl(candidate.url);
  if (checked.error) throw new Error(checked.error);
  const startedAt = Date.now();
  let navStatus = null;
  let navResponse = null;
  const onResponse = (res) => {
    try {
      if (res.request().isNavigationRequest()) {
        navResponse = res;
        navStatus = res.status();
      }
    } catch {
                                       
    }
  };
  page.on('response', onResponse);
  let response = null;
  let navError = null;
  try {
    response = await page.goto(checked.url, {
      waitUntil: 'commit',
      timeout: Math.max(1, timeoutMs),
    });
  } catch (err) {
    navError = err;
  } finally {
    page.off('response', onResponse);
  }
  if (!response) response = navResponse;
  if (!response) {
    if (navError && looksLikeBrowserGone(navError)) throw navError;
    if (navError && /Timeout/i.test(errorMessage(navError))) throw timeoutError();
    if (navStatus !== null) throw new Error(`HTTP ${navStatus}`);
    if (navError) throw new Error(`浏览器页面导航失败：${firstLine(errorMessage(navError), 160)}`);
    throw new Error('未收到视频响应');
  }

  const status = response.status();
  if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);

                                                            
  const chain = [];
  let req = null;
  try {
    req = response.request();
    while (req) {
      chain.push(req.url());
      req = req.redirectedFrom();
    }
  } catch {
                                                
  }
  const finalUrl = response.url() || checked.url;
  for (const url of [...chain, finalUrl]) {
    if (!url) continue;
    if (checkMediaUrl(url).error) throw new Error('视频被重定向到不允许的地址，已拒绝');
  }

  const headers = response.headers();
  const rawType = headers['content-type'] || '';
  const mime = rawType.split(';')[0].trim().toLowerCase();
  if (mime !== 'video/mp4') throw new Error(`返回的不是 MP4（Content-Type: ${mime || '未知'}）`);
  const lengthHeader = headers['content-length'];
  if (lengthHeader && Number(lengthHeader) > maxBytes) {
    throw new Error(`视频超过 ${Math.round(maxBytes / 1048576)}MB，无法用页面导航回退`);
  }

  const remaining = Math.max(1, timeoutMs - (Date.now() - startedAt));
  let bytes;
  try {
    bytes = await withTimeoutReject(response.body(), remaining);
  } catch (err) {
    if (err && err.name === 'TimeoutError') throw err;
    if (looksLikeBrowserGone(err)) throw err;
    throw new Error(`读取视频内容失败：${firstLine(errorMessage(err), 140)}`);
  }
  if (!bytes || !bytes.length) throw new Error('视频内容为空');
  if (bytes.length > maxBytes) throw new Error(`视频超过 ${Math.round(maxBytes / 1048576)}MB，已停止`);
  return { bytes, finalUrl, mime, transport: 'browser-nav' };
}

   
                                                          
                                               
   
export function createMediaJob({ config, browserManager, logger }) {
  return async function mediaJob(body) {
    const startedAt = Date.now();
    let browserLease = false;
    try {
      const req = validateMediaRequest(body);
      const { folder, media } = req;
      if (!media.length) return { ok: true, folder, media: [], saved: 0, failed: 0 };

      const absFolder = resolveInsideRoot(config.downloadRoot, folder);
      try {
        await fs.promises.mkdir(absFolder, { recursive: true });
      } catch (err) {
        throw new JobError(`无法创建媒体目录（${folder}）：${friendlyFsError(err)}。请检查 downloadRoot 是否存在且可写。`);
      }
      if (!browserManager || typeof browserManager.acquire !== 'function') {
        throw new JobError('保存视频/GIF 需要 Helper 浏览器，但浏览器管理器不可用。');
      }

      const deadline = startedAt + MEDIA_JOB_BUDGET_MS;
      const results = [];
      let context = null;
      let browserAbort = null;
      let browserLogged = false;

      async function ensureContext() {
        if (context) return context;
        context = await browserManager.acquire();
        browserLease = true;
        if (!browserLogged) {
          logger.info('视频/GIF 下载使用 Helper 浏览器网络（DoH / 正常 UA / profile cookies）');
          browserLogged = true;
        }
        return context;
      }

      for (let i = 0; i < media.length; i += 1) {
        const item = media[i];
        const index = normalizeIndex(item, i);
        const type = normalizeType(item);
        if (!isPlainObject(item)) {
          const message = '视频/GIF 项格式无效（应为对象）。';
          results.push({ ok: false, index, type, error: message, errors: [message] });
          continue;
        }
        if (browserAbort) {
          results.push({ ok: false, index, type, error: browserAbort, errors: [browserAbort] });
          continue;
        }

        const { candidates, errors } = buildCandidates(item);
        if (!candidates.length) {
          const error = errors[errors.length - 1] || '没有可下载的 MP4 地址（variants 为空或全部无效）';
          results.push({ ok: false, index, type, error, errors });
          logger.warn(`视频/GIF 下载失败：index=${index}，类型=${type}，${firstLine(error, 220)}`);
          continue;
        }

        let ctx;
        try {
          ctx = await ensureContext();
        } catch (err) {
          const message = err instanceof JobError
            ? err.message
            : `无法启动 Helper 浏览器保存视频/GIF：${firstLine(errorMessage(err), 200)}`;
          throw new JobError(message);
        }

        let success = null;
        for (const candidate of candidates) {
          if (browserAbort) break;
          const remaining = deadline - Date.now();
          if (remaining <= 1000) {
            errors.push(`下载超时：Helper 媒体作业达到总时长上限（${Math.round(MEDIA_JOB_BUDGET_MS / 1000)} 秒）`);
            break;
          }
          const timeoutMs = Math.min(MEDIA_FETCH_TIMEOUT_MS, remaining);
          const label = candidate.bitrate > 0 ? `${Math.round(candidate.bitrate / 1000)}kbps` : '码率未知';
          logger.info(`视频/GIF 开始下载：index=${index}，类型=${type}，MP4 候选=${label}，${firstLine(candidate.url, 180)}`);

          let file;
          try {
            file = await openTempFile(absFolder, type, index);
          } catch (err) {
            errors.push(`写入失败：${friendlyFsError(err)}`);
            break;
          }

          let page = null;
          const progress = { received: 0 };
          let outcome = null;
          let writtenOk = false;
          const progressTimer = setInterval(() => {
            if (progress.received > 0) {
              logger.info(`视频/GIF 下载中：index=${index}，已写入 ${(progress.received / 1048576).toFixed(1)} MB…`);
            }
          }, 15000);
          try {
            page = await createMediaPage(ctx, logger);
            try {
              outcome = await fetchMediaViaBrowserFetch(page, candidate, {
                timeoutMs,
                maxBytes: MEDIA_MAX_BYTES,
                handle: file.handle,
                progress,
              });
            } catch (err) {
              if (
                looksLikeBrowserGone(err)
                || (err && typeof err.code === 'string' && err.code)
                || (err && err.name === 'TimeoutError')
                || (err && err.name === 'SizeLimitError')
                || progress.received > 0
              ) {
                throw err;
              }
              const remainForFallback = Math.min(deadline - Date.now(), MEDIA_FETCH_TIMEOUT_MS);
              if (remainForFallback <= 1000) throw err;
              logger.warn(`视频/GIF 浏览器流式下载失败，尝试页面导航回退（index=${index}）：${firstLine(errorMessage(err), 180)}`);
              const fallback = await fetchMediaViaNavigation(page, candidate, {
                timeoutMs: remainForFallback,
                maxBytes: Math.min(MEDIA_MAX_BYTES, MEDIA_FALLBACK_MAX_BYTES),
              });
              await writeAll(file.handle, fallback.bytes);
              progress.received = fallback.bytes.length;
              outcome = {
                bytes: fallback.bytes.length,
                finalUrl: fallback.finalUrl,
                mime: fallback.mime,
                transport: 'browser-nav',
              };
              errors.push(`（MP4 ${label}）流式下载失败，已改用页面导航回退：${firstLine(errorMessage(err), 140)}`);
            }

            if (!outcome || !outcome.bytes || progress.received !== outcome.bytes) {
              throw new Error('视频写入字节数与响应不一致');
            }
            await file.handle.close();
            file.closed = true;
            const finalFile = await finalizeTempFile(absFolder, file.absPath, `${type}_${index}.mp4`);
            writtenOk = true;
            success = {
              ok: true,
              index,
              type,
              file: finalFile.basename,
              bytes: outcome.bytes,
              source: 'mp4',
              bitrate: candidate.bitrate,
              transport: outcome.transport || 'browser',
            };
            break;
          } catch (err) {
            if (looksLikeBrowserGone(err)) {
              browserAbort = '浏览器已关闭或崩溃，后续视频/GIF 未下载';
              await browserManager.invalidate(errorMessage(err)).catch(() => {});
              context = null;
              errors.push('Helper 浏览器在下载视频/GIF 时关闭或崩溃');
              logger.warn(`Helper 浏览器在下载视频/GIF 时关闭/崩溃（index=${index}）；后续媒体本次未保存`);
              break;
            }
            if (err && typeof err.code === 'string' && err.code) {
              errors.push(`写入失败：${friendlyFsError(err)}`);
              break;
            }
            if (err && err.name === 'TimeoutError') {
              errors.push(`（MP4 ${label}）下载超时（${Math.round(timeoutMs / 1000)} 秒）`);
            } else {
              errors.push(`（MP4 ${label}）${errorMessage(err)}`);
            }
          } finally {
            clearInterval(progressTimer);
            if (page) {
              try { await page.close(); } catch {                                        }
            }
            if (file) {
              if (!file.closed) {
                try { await file.handle.close(); } catch {              }
              }
              if (!writtenOk) {
                try { await fs.promises.unlink(file.absPath); } catch {              }
              }
            }
          }
        }

        if (success) {
          results.push(success);
          logger.info(
            `视频/GIF 已保存：${folder}/${success.file}（index=${index}，类型=${type}，来源=mp4，码率=${success.bitrate || '未知'}，传输=${success.transport}，${success.bytes} 字节）`
            + (errors.length ? `；备注：${firstLine(errors[errors.length - 1], 180)}` : ''),
          );
        } else {
          const error = errors[errors.length - 1] || '视频/GIF 下载失败';
          results.push({ ok: false, index, type, error, errors });
          logger.warn(`视频/GIF 下载失败：index=${index}，类型=${type}，${firstLine(error, 220)}${errors.length > 1 ? `（共 ${errors.length} 条错误）` : ''}`);
        }
      }

      const saved = results.filter((entry) => entry.ok).length;
      const failed = results.length - saved;
      logger.info(`媒体作业完成：folder=${folder}，成功 ${saved} 个，失败 ${failed} 个，用时 ${Date.now() - startedAt}ms`);
      return { ok: true, folder, media: results, saved, failed };
    } catch (err) {
      const message = err instanceof JobError || err instanceof PathValidationError
        ? err.message
        : `媒体作业内部错误：${errorMessage(err)}`;
      const stack = !(err instanceof JobError) && err && err.stack ? `\n${err.stack}` : '';
      logger.error(`媒体作业失败：${message}${stack}`);
      return { ok: false, error: message };
    } finally {
      if (browserLease) {
        try { browserManager.release(); } catch {              }
      }
    }
  };
}

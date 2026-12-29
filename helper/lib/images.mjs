   
                                                                            
                                                                   
  
         
                                                                            
                                                                     
                                                                               
                                                                                 
                                                                                
                                                                                  
                                                     
                                                                                 
                                                                               
                                    
   
import fs from 'node:fs';
import {
  PathValidationError,
  validateFolder,
  resolveInsideRoot,
  writeFileWithMode,
  friendlyFsError,
} from './paths.mjs';
import { JobError, errorMessage, firstLine, isPlainObject, looksLikeBrowserGone } from './util.mjs';

const IMAGE_FETCH_TIMEOUT_MS = 45000;
const IMAGE_MAX_BYTES = 40 * 1024 * 1024;
const IMAGES_JOB_BUDGET_MS = 210000;
const MAX_REDIRECTS = 5;
const MAX_IMAGES = 200;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';

const MIME_EXT = Object.freeze({
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/svg+xml': 'svg',
});

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function extFromMime(mime) {
  return MIME_EXT[mime] || null;
}

function extFromUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const format = (url.searchParams.get('format') || '').toLowerCase();
    if (/^(jpg|jpeg|png|webp|gif|avif|bmp|svg)$/.test(format)) return format === 'jpeg' ? 'jpg' : format;
    const match = url.pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (match) {
      const ext = match[1].toLowerCase();
      if (ext === 'jpeg') return 'jpg';
      if (/^(jpg|png|webp|gif|avif|bmp|svg)$/.test(ext)) return ext;
    }
  } catch {
                
  }
  return null;
}

                                                                        
function checkImageUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return { error: '缺少图片 URL' };
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: '图片 URL 无效' };
  }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'pbs.twimg.com' || (url.port && url.port !== '443') || url.username || url.password) {
    return { error: `只允许 https://pbs.twimg.com/ 的图片 URL（拒绝：${firstLine(raw, 140)}）` };
  }
  return { url: url.href };
}

function normalizeIndex(item, position) {
  const raw = item && typeof item === 'object' ? Number(item.index) : Number.NaN;
  return Number.isInteger(raw) && raw > 0 && raw <= 999999999 ? raw : position + 1;
}

   
                                                                    
                                                   
                                                                             
                                                                                 
                                                                                 
   
function buildCandidates(item, original) {
  const originalRaw = typeof item.originalUrl === 'string' ? item.originalUrl.trim() : '';
  const largeRaw = typeof item.largeUrl === 'string' ? item.largeUrl.trim() : '';
  const order = [];
  if (original !== false) {
    if (originalRaw) order.push({ url: originalRaw, source: 'original' });
    if (largeRaw) order.push({ url: largeRaw, source: 'large' });
  } else if (largeRaw) {
    order.push({ url: largeRaw, source: 'large' });
  } else if (originalRaw) {
    order.push({ url: originalRaw, source: 'original' });
  }

  const candidates = [];
  const errors = [];
  const seen = new Set();
  for (const entry of order) {
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);
    const checked = checkImageUrl(entry.url);
    if (checked.error) {
      errors.push(`（${entry.source}）${checked.error}`);
      continue;
    }
    candidates.push({ url: checked.url, source: entry.source });
  }
  return { candidates, errors };
}

async function readBodyLimited(response, maxBytes) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
                      
        }
        throw new Error('图片超过 40MB，已跳过');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
                  
    }
  }
  return Buffer.concat(chunks, total);
}

   
                                                                               
                                                                              
                                                 
   
async function fetchImageOnce(rawUrl, timeoutMs, userAgent = USER_AGENT) {
  let currentUrl = rawUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    let response = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const checked = checkImageUrl(currentUrl);
      if (checked.error) throw new Error(checked.error);
      response = await fetch(checked.url, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': userAgent || USER_AGENT,
          Referer: 'https://x.com/',
          Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        if (response.body) {
          try {
            await response.body.cancel();
          } catch {
                        
          }
        }
        if (!location) throw new Error(`HTTP ${response.status} 重定向但缺少 Location`);
        if (hop === MAX_REDIRECTS) throw new Error('重定向次数过多');
        let nextUrl;
        try {
          nextUrl = new URL(location, checked.url).href;
        } catch {
          throw new Error('重定向地址无效');
        }
        const nextCheck = checkImageUrl(nextUrl);
        if (nextCheck.error) throw new Error('图片被重定向到不允许的主机，已拒绝');
        currentUrl = nextCheck.url;
        continue;
      }
      break;
    }
    if (!response) throw new Error('未收到图片响应');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const rawType = response.headers.get('content-type') || '';
    const mime = rawType.split(';')[0].trim().toLowerCase();
    if (!mime.startsWith('image/')) throw new Error(`返回的不是图片（Content-Type: ${mime || '未知'}）`);

    const lengthHeader = response.headers.get('content-length');
    if (lengthHeader && Number(lengthHeader) > IMAGE_MAX_BYTES) throw new Error('图片超过 40MB，已跳过');

    const bytes = await readBodyLimited(response, IMAGE_MAX_BYTES);
    if (!bytes.length) throw new Error('图片内容为空');
    const ext = extFromMime(mime) || extFromUrl(currentUrl) || 'jpg';
    return { bytes, ext, mime, finalUrl: currentUrl };
  } finally {
    clearTimeout(timer);
  }
}

   
                                                                             
                                                                                
                                                                      
                                                                                
                                              
   
async function fetchImageViaBrowser(page, rawUrl, timeoutMs) {
  const checked = checkImageUrl(rawUrl);
  if (checked.error) throw new Error(checked.error);
  const deadline = Date.now() + Math.max(1, timeoutMs);
  let navStatus = null;
  let navError = null;
  let response = null;
  const onResponse = (res) => {
    try {
      if (res.request().isNavigationRequest()) navStatus = res.status();
    } catch {
                                       
    }
  };
  page.on('response', onResponse);
  try {
    response = await page.goto(checked.url, {
      waitUntil: 'load',
      timeout: Math.max(1, deadline - Date.now()),
    });
  } catch (err) {
    navError = err;
  } finally {
    page.off('response', onResponse);
  }

  if (navError) {
    const message = errorMessage(navError);
    if (/ERR_HTTP_RESPONSE_CODE_FAILURE/i.test(message)) {
      throw new Error(`HTTP ${navStatus === null ? '4xx/5xx' : navStatus}`);
    }
    if (/Timeout|timeout/i.test(message)) {
      const err = new Error('下载超时');
      err.name = 'TimeoutError';
      throw err;
    }
    throw new Error(`浏览器图片请求失败：${firstLine(message, 160)}`);
  }
  if (!response) throw new Error('未收到图片响应');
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
    const hop = checkImageUrl(url);
    if (hop.error) throw new Error('图片被重定向到不允许的主机，已拒绝');
  }

  const headers = response.headers();
  const rawType = headers['content-type'] || '';
  const mime = rawType.split(';')[0].trim().toLowerCase();
  if (!mime.startsWith('image/')) throw new Error(`返回的不是图片（Content-Type: ${mime || '未知'}）`);
  const lengthHeader = headers['content-length'];
  if (lengthHeader && Number(lengthHeader) > IMAGE_MAX_BYTES) throw new Error('图片超过 40MB，已跳过');

  let bytes;
  try {
    bytes = await response.body();
  } catch (err) {
    throw new Error(`读取图片内容失败：${firstLine(errorMessage(err), 120)}`);
  }
  if (bytes.length > IMAGE_MAX_BYTES) throw new Error('图片超过 40MB，已跳过');
  if (!bytes.length) throw new Error('图片内容为空');
  const ext = extFromMime(mime) || extFromUrl(finalUrl) || 'jpg';
  return { bytes, ext, mime, finalUrl, transport: 'browser' };
}

function validateImagesRequest(body) {
  if (!isPlainObject(body)) throw new JobError('请求体必须是 JSON 对象。');
  let folder;
  try {
    folder = validateFolder(body.folder);
  } catch (err) {
    if (err instanceof PathValidationError) throw new JobError(err.message);
    throw err;
  }
  if (!Array.isArray(body.images)) throw new JobError('images 必须是数组。');
  if (body.images.length > MAX_IMAGES) throw new JobError(`images 数量过多（最多 ${MAX_IMAGES} 张）。`);
  return { folder, original: body.original !== false, images: body.images };
}

   
                                                          
                                               
   
export function createImagesJob({ config, browserManager, logger }) {
  return async function imagesJob(body) {
    const startedAt = Date.now();
    let page = null;
    let browserLease = false;
    try {
      const req = validateImagesRequest(body);
      const { folder, original, images } = req;
      if (!images.length) return { ok: true, folder, images: [], saved: 0, failed: 0 };

      const absFolder = resolveInsideRoot(config.downloadRoot, folder);
      try {
        await fs.promises.mkdir(absFolder, { recursive: true });
      } catch (err) {
        throw new JobError(`无法创建图片目录（${folder}）：${friendlyFsError(err)}。请检查 downloadRoot 是否存在且可写。`);
      }

      const deadline = startedAt + IMAGES_JOB_BUDGET_MS;
      const results = [];
      if (browserManager && typeof browserManager.acquire === 'function') {
        try {
          const context = await browserManager.acquire();
          browserLease = true;
          page = await context.newPage();
          try {
            page.setDefaultTimeout(IMAGE_FETCH_TIMEOUT_MS);
            page.setDefaultNavigationTimeout(IMAGE_FETCH_TIMEOUT_MS);
          } catch {
                          
          }
          logger.info('图片下载使用 Helper 浏览器网络（DoH / 正常 UA / profile cookies）');
        } catch (err) {
          page = null;
          logger.warn(`无法启动 Helper 浏览器下载图片，回退 Node fetch：${firstLine(errorMessage(err), 220)}`);
        }
      } else {
        logger.warn('未提供 browserManager，图片下载回退 Node fetch');
      }

      for (let i = 0; i < images.length; i += 1) {
        const item = images[i];
        const index = normalizeIndex(item, i);
        if (!isPlainObject(item)) {
          const message = '图片项格式无效（应为对象）。';
          results.push({ ok: false, index, error: message, errors: [message] });
          continue;
        }
        const { candidates, errors } = buildCandidates(item, original);
        if (!candidates.length) {
          results.push({
            ok: false,
            index,
            error: errors[errors.length - 1] || '没有可下载的图片 URL（originalUrl 与 largeUrl 均为空）',
            errors,
          });
          continue;
        }

        let result = null;
        for (const candidate of candidates) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) {
            errors.push(`（${candidate.source}）下载超时：Helper 图片作业达到总时长上限（${Math.round(IMAGES_JOB_BUDGET_MS / 1000)} 秒）`);
            break;
          }
          const timeoutMs = Math.min(IMAGE_FETCH_TIMEOUT_MS, remaining);
          try {
            let got;
            let viaBrowser = false;
            if (page) {
              try {
                got = await fetchImageViaBrowser(page, candidate.url, timeoutMs);
                viaBrowser = true;
              } catch (err) {
                if (looksLikeBrowserGone(err)) {
                  await browserManager.invalidate(errorMessage(err)).catch(() => {});
                  page = null;
                  logger.warn('Helper 浏览器在下载图片时关闭/崩溃，后续图片改用 Node fetch');
                }
                throw err;
              }
            } else {
              got = await fetchImageOnce(candidate.url, timeoutMs, config.userAgent);
            }
            let written;
            try {
              written = await writeFileWithMode(absFolder, `image_${index}.${got.ext}`, got.bytes, { mode: 'uniquify' });
            } catch (err) {
              if (err instanceof PathValidationError) {
                errors.push(`（${candidate.source}）${err.message}`);
              } else {
                errors.push(`（${candidate.source}）写入失败：${friendlyFsError(err)}`);
              }
                                                                             
              break;
            }
            result = {
              ok: true,
              index,
              file: written.basename,
              bytes: got.bytes.length,
              source: candidate.source,
              transport: viaBrowser ? 'browser' : 'node',
            };
            break;
          } catch (err) {
            let message;
            if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
              message = `下载超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒）`;
            } else if (err instanceof TypeError) {
              const cause = err.cause && (err.cause.code || err.cause.message) ? ` / ${err.cause.code || err.cause.message}` : '';
              message = `网络请求失败（${firstLine(errorMessage(err), 100)}${firstLine(cause, 80)}）`;
            } else {
              message = errorMessage(err);
            }
            errors.push(`（${candidate.source}）${message}`);
          }
        }

        if (result) {
          results.push(result);
          logger.info(`图片已保存：${folder}/${result.file}（index=${index}，来源=${result.source}，传输=${result.transport}，${result.bytes} 字节）`);
        } else {
          const error = errors[errors.length - 1] || '图片下载失败';
          results.push({ ok: false, index, error, errors });
          logger.warn(`图片下载失败：index=${index}，${firstLine(error, 220)}${errors.length > 1 ? `（共 ${errors.length} 条错误）` : ''}`);
        }
      }

      const saved = results.filter((entry) => entry.ok).length;
      const failed = results.length - saved;
      logger.info(`图片作业完成：folder=${folder}，成功 ${saved} 张，失败 ${failed} 张，用时 ${Date.now() - startedAt}ms`);
      return { ok: true, folder, images: results, saved, failed };
    } catch (err) {
      const message = err instanceof JobError || err instanceof PathValidationError
        ? err.message
        : `图片作业内部错误：${errorMessage(err)}`;
      const stack = !(err instanceof JobError) && err && err.stack ? `\n${err.stack}` : '';
      logger.error(`图片作业失败：${message}${stack}`);
      return { ok: false, error: message };
    } finally {
      if (page) {
        try {
          await page.close();
        } catch {
                                                  
        }
      }
      if (browserLease) {
        try { browserManager.release(); } catch {              }
      }
    }
  };
}

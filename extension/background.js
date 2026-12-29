'use strict';

   
                                       
  
                                                           
                                                                                             
                                                                            
                                            
                                                                                 
                                                                                  
                                                                            
                                                                                
                                                                             
                                                                              
  
                                                                                
                                                                                
                                                           
   

const MAX_DIMENSION = 16000;                                                  
const MAX_IMAGES = 30;
const MAX_MEDIA = 20;
const MAX_MEDIA_VARIANTS = 12;
const MAX_HLS = 20;
const MAX_HLS_VARIANTS = 8;
const MAX_GIFS = 20;
const HELPER_MEDIA_TIMEOUT_MS = 270000;
const HELPER_HLS_TIMEOUT_MS = 660000;
const HELPER_GIF_TIMEOUT_MS = 330000;
const HELPER_ZIP_TIMEOUT_MS = 660000;
const HELPER_CHOOSE_FOLDER_TIMEOUT_MS = 620000;
const FETCH_TIMEOUT_MS = 45000;
const DOWNLOAD_TIMEOUT_MS = 60000;
const HELPER_DEFAULTS = Object.freeze({
  helperEnabled: true,
  helperUrl: 'http://127.0.0.1:18777',
  helperToken: '',
});
const HELPER_PING_TIMEOUT_MS = 2500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

                                                                        
                                                                         
                                                                        

let tail = Promise.resolve();
function enqueue(task) {
  const run = tail.then(task, task);
  tail = run.then(() => {}, () => {});
  return run;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string' || !message.type.startsWith('XPC_')) return;
  if (message.type === 'XPC_PING') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return;
  }
  if (message.type === 'XPC_HELPER_PING') {
    handleHelperPing().then((result) => {
      try { sendResponse(result); } catch {                            }
    }).catch((err) => {
      try { sendResponse({ ok: false, error: (err && err.message) || String(err || 'Helper 检测失败') }); } catch {              }
    });
    return true;
  }
  if (message.type === 'XPC_HELPER_CHOOSE_FOLDER') {
                                                                             
                                                                              
                                                                      
    handleHelperChooseFolder().then((result) => {
      try { sendResponse(result); } catch {                        }
    }).catch((err) => {
      try { sendResponse({ ok: false, error: (err && err.message) || String(err || 'Helper 目录选择失败') }); } catch {              }
    });
    return true;
  }
  const job = () =>
    handleMessage(message, sender).catch((err) => ({
      ok: false,
      error: err && err.message ? err.message : String(err || '未知错误'),
    }));
  enqueue(job).then((result) => {
    try { sendResponse(result); } catch {                      }
  });
  return true;
});

async function handleMessage(message, sender) {
  switch (message.type) {
    case 'XPC_CAPTURE':
      return handleCapture(message, sender);
    case 'XPC_SAVE_IMAGES':
      return handleSaveImages(message);
    case 'XPC_SAVE_META':
      return handleSaveMeta(message);
    case 'XPC_TOUCH_AUTHOR':
      return handleTouchAuthor(message);
    case 'XPC_HELPER_PING':
      return handleHelperPing();
    case 'XPC_HELPER_CHOOSE_FOLDER':
      return handleHelperChooseFolder();
    case 'XPC_HELPER_SCREENSHOT':
      return handleHelperScreenshot(message);
    case 'XPC_HELPER_SAVE_IMAGES':
      return handleHelperSaveImages(message);
    case 'XPC_HELPER_SAVE_MEDIA':
      return handleHelperSaveMedia(message);
    case 'XPC_HELPER_SAVE_HLS':
      return handleHelperSaveHls(message);
    case 'XPC_HELPER_CONVERT_GIF':
      return handleHelperConvertGif(message);
    case 'XPC_HELPER_ZIP':
      return handleHelperZip(message);
    case 'XPC_HELPER_INSPECT':
      return handleHelperInspect(message);
    case 'XPC_HELPER_SAVE_META':
      return handleHelperSaveMeta(message);
    case 'XPC_HELPER_TOUCH_AUTHOR':
      return handleHelperTouchAuthor(message);
    default:
      return { ok: false, error: '未知操作：' + message.type };
  }
}

                                                                        
                                                                         
                                                                        

function normalizeHelperUrl(input) {
  const raw = String(input == null ? '' : input).trim().replace(/\/+$/, '');
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function getHelperConfig() {
  let stored = {};
  try {
    stored = await chrome.storage.sync.get(HELPER_DEFAULTS);
  } catch {                    }
  const merged = { ...HELPER_DEFAULTS, ...(stored || {}) };
  return {
    enabled: merged.helperEnabled !== false,
    url: normalizeHelperUrl(merged.helperUrl),
    token: String(merged.helperToken || ''),
  };
}

async function callHelper(pathname, { method = 'POST', body, timeoutMs = 30000 } = {}) {
  const config = await getHelperConfig();
  if (!config.enabled) return { ok: false, disabled: true, error: '本地 Helper 未启用' };
  if (!config.url) return { ok: false, error: '本地 Helper 地址无效（需为 http://127.0.0.1:端口）' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (config.token) headers['X-XPC-Token'] = config.token;
    const response = await fetch(config.url + pathname, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
    let data = null;
    try { data = await response.json(); } catch {                     }
    if (!response.ok) {
      const error = data && data.error
        ? data.error
        : response.status === 401 ? '本地 Helper 访问令牌不匹配'
          : response.status === 403 ? '本地 Helper 拒绝了请求来源'
            : `本地 Helper 返回 HTTP ${response.status}`;
      return { ok: false, error, status: response.status };
    }
    if (!data || typeof data !== 'object') return { ok: false, error: '本地 Helper 返回了无效响应' };
    return data;
  } catch (err) {
    if (err && err.name === 'AbortError') return { ok: false, timeout: true, error: '连接本地 Helper 超时' };
    return { ok: false, offline: true, error: '无法连接本地 Helper：' + ((err && err.message) || String(err || '')) };
  } finally {
    clearTimeout(timer);
  }
}

async function handleHelperPing() {
  const config = await getHelperConfig();
  if (!config.enabled) return { ok: false, enabled: false, error: '本地 Helper 未启用' };
  const result = await callHelper('/ping', { method: 'GET', timeoutMs: HELPER_PING_TIMEOUT_MS });
  return { ...result, enabled: true, url: config.url };
}

async function handleHelperChooseFolder() {
                                                                          
                                                                           
  const keepAlive = setInterval(() => {
    try { chrome.runtime.getPlatformInfo(() => {}); } catch {              }
  }, 20000);
  let result;
  try {
    result = await callHelper('/choose-folder', {
      method: 'POST',
      timeoutMs: HELPER_CHOOSE_FOLDER_TIMEOUT_MS,
    });
  } finally {
    clearInterval(keepAlive);
  }
  if (!result.ok && result.status === 404) {
    return {
      ...result,
      error: '本地 Helper 不支持选择保存根目录（可能版本过旧，需要 Helper v1.0.0）。请更新并重启 Helper 后重试。',
    };
  }
  return result;
}

async function handleHelperScreenshot(message) {
  if (!message.tweetUrl) return { ok: false, error: '缺少帖子链接' };
  const display = message.display && typeof message.display === 'object' ? {
    displayed: message.display.displayed === 'translated' ? 'translated' : 'original',
    original: String(message.display.original || ''),
    translated: message.display.translated ? String(message.display.translated) : null,
    originalLanguage: message.display.originalLanguage || null,
    translatedLanguage: message.display.translatedLanguage || null,
  } : null;
  return callHelper('/screenshot', {
    body: {
      tweetId: message.tweetId ? String(message.tweetId) : null,
      tweetUrl: String(message.tweetUrl),
      folder: sanitizeFolder(message.folder),
      fileName: safeFileName(message.fileName || 'post.png', 'post.png'),
      scale: Number(message.scale) === 1 ? 1 : 2,
      expectLiked: message.expectLiked === true,
      overwrite: message.overwrite === true,
      display,
    },
    timeoutMs: 185000,
  });
}

async function handleHelperInspect(message) {
  const folder = sanitizeFolder(message.folder);
  const result = await callHelper('/inspect', {
    body: {
      folder,
      tweetId: message.tweetId ? String(message.tweetId) : null,
    },
    timeoutMs: 20000,
  });
  if (!result.ok && result.status === 404) {
    return {
      ...result,
      error: '本地 Helper 不支持检查已有收藏（可能版本过旧，需要 Helper v1.0.0）。',
    };
  }
  return result;
}

async function handleHelperSaveImages(message) {
  const folder = sanitizeFolder(message.folder);
  const input = Array.isArray(message.images) ? message.images.slice(0, MAX_IMAGES) : [];
  if (!input.length) return { ok: true, folder, images: [], saved: 0, failed: 0 };
  const images = input.map((image, i) => ({
    index: Number.isInteger(image && image.index) && image.index > 0 ? image.index : i + 1,
    originalUrl: isHttpUrl(image && image.originalUrl) ? image.originalUrl : null,
    largeUrl: isHttpUrl(image && image.largeUrl) ? image.largeUrl : null,
  }));
  return callHelper('/images', {
    body: { folder, original: message.original !== false, images },
    timeoutMs: 240000,
  });
}

async function handleHelperSaveMedia(message) {
  const folder = sanitizeFolder(message.folder);
  const input = Array.isArray(message.media) ? message.media.slice(0, MAX_MEDIA) : [];
  if (!input.length) return { ok: true, folder, media: [], saved: 0, failed: 0 };
  const media = input.map((item, i) => {
    const rawVariants = Array.isArray(item && item.variants) ? item.variants.slice(0, MAX_MEDIA_VARIANTS) : [];
    return {
      index: Number.isInteger(item && item.index) && item.index > 0 ? item.index : i + 1,
      type: item && item.type === 'gif' ? 'gif' : 'video',
      variants: rawVariants.map((variant) => ({
        url: isHttpUrl(variant && variant.url) ? variant.url : null,
        bitrate: Number.isFinite(Number(variant && variant.bitrate)) ? Math.round(Number(variant.bitrate)) : 0,
      })),
      width: item && Number.isFinite(Number(item.width)) ? Math.round(Number(item.width)) : null,
      height: item && Number.isFinite(Number(item.height)) ? Math.round(Number(item.height)) : null,
      durationMs: item && Number.isFinite(Number(item.durationMs)) ? Math.round(Number(item.durationMs)) : null,
    };
  });
                                                                                
                                                                               
                                                  
  const keepAlive = setInterval(() => {
    try { chrome.runtime.getPlatformInfo(() => {}); } catch {              }
  }, 20000);
  let result;
  try {
    result = await callHelper('/media', {
      body: { folder, media },
      timeoutMs: HELPER_MEDIA_TIMEOUT_MS,
    });
  } finally {
    clearInterval(keepAlive);
  }
  if (!result.ok && result.status === 404) {
    return {
      ...result,
      error: '本地 Helper 不支持保存视频/GIF（可能版本过旧，需要 Helper v1.0.0）。请更新并重启 Helper 后重试。',
    };
  }
  return result;
}

async function handleHelperSaveHls(message) {
  const folder = sanitizeFolder(message.folder);
  const input = Array.isArray(message.items) ? message.items.slice(0, MAX_HLS) : [];
  if (!input.length) return { ok: true, folder, hls: [], saved: 0, failed: 0 };
  const items = input.map((item, i) => {
    const rawVariants = Array.isArray(item && item.hlsVariants)
      ? item.hlsVariants.slice(0, MAX_HLS_VARIANTS)
      : [];
    return {
      index: Number.isInteger(item && item.index) && item.index > 0 ? item.index : i + 1,
      type: item && item.type === 'gif' ? 'gif' : 'video',
      hlsVariants: rawVariants.map((variant) => ({
        url: isHttpUrl(variant && variant.url) ? variant.url : null,
        bitrate: Number.isFinite(Number(variant && variant.bitrate)) ? Math.round(Number(variant.bitrate)) : 0,
      })),
      width: item && Number.isFinite(Number(item.width)) ? Math.round(Number(item.width)) : null,
      height: item && Number.isFinite(Number(item.height)) ? Math.round(Number(item.height)) : null,
      durationMs: item && Number.isFinite(Number(item.durationMs)) ? Math.round(Number(item.durationMs)) : null,
    };
  });
                                                                                   
                                                                               
  const keepAlive = setInterval(() => {
    try { chrome.runtime.getPlatformInfo(() => {}); } catch {              }
  }, 20000);
  let result;
  try {
    result = await callHelper('/hls', {
      body: { folder, items },
      timeoutMs: HELPER_HLS_TIMEOUT_MS,
    });
  } finally {
    clearInterval(keepAlive);
  }
  if (!result.ok && result.status === 404) {
    return {
      ...result,
      error: '本地 Helper 不支持 HLS 合并（可能版本过旧，需要 Helper v1.0.0）。请更新并重启 Helper 后重试。',
    };
  }
  return result;
}

async function handleHelperConvertGif(message) {
  const folder = sanitizeFolder(message.folder);
  const input = Array.isArray(message.items) ? message.items.slice(0, MAX_GIFS) : [];
  if (!input.length) return { ok: true, folder, gifs: [], saved: 0, failed: 0 };
  const items = input.map((item, i) => ({
    index: Number.isInteger(item && item.index) && item.index > 0 ? item.index : i + 1,
    sourceFile: item && typeof item.sourceFile === 'string'
      ? item.sourceFile.trim()
      : '',
  }));
                                                                                 
                                                                          
  const keepAlive = setInterval(() => {
    try { chrome.runtime.getPlatformInfo(() => {}); } catch {              }
  }, 20000);
  let result;
  try {
    result = await callHelper('/gif', {
      body: { folder, items },
      timeoutMs: HELPER_GIF_TIMEOUT_MS,
    });
  } finally {
    clearInterval(keepAlive);
  }
  if (!result.ok && result.status === 404) {
    return {
      ...result,
      error: '本地 Helper 不支持 GIF 转码（可能版本过旧，需要 Helper v1.0.0）。请更新并重启 Helper 后重试。',
    };
  }
  return result;
}

async function handleHelperZip(message) {
  const folder = sanitizeFolder(message && message.folder);
  if (!folder) return { ok: false, error: '缺少帖子目录，无法生成 ZIP。' };
  const mode = message && message.mode === 'only' ? 'only' : 'copy';
                                                                            
                                                                       
  const keepAlive = setInterval(() => {
    try { chrome.runtime.getPlatformInfo(() => {}); } catch {              }
  }, 20000);
  let result;
  try {
    result = await callHelper('/zip', {
      body: { folder, mode },
      timeoutMs: HELPER_ZIP_TIMEOUT_MS,
    });
  } finally {
    clearInterval(keepAlive);
  }
  if (!result.ok && result.status === 404) {
    return {
      ...result,
      error: '本地 Helper 不支持 ZIP 输出（可能版本过旧，需要 Helper v1.0.0）。请更新并重启 Helper 后重试；原文件已保留。',
    };
  }
  return result;
}

async function helperWriteFiles(files) {
  return callHelper('/write', { body: { files }, timeoutMs: 30000 });
}

async function handleHelperSaveMeta(message) {
  const folder = sanitizeFolder(message.folder);
  if (!message.meta || typeof message.meta !== 'object') {
    return { ok: false, error: '缺少元数据' };
  }
  const meta = message.meta;
  meta.savedAt = new Date().toISOString();

  let metaName = safeFileName(message.metaFile || 'post.json', 'post.json');
  if (!/\.json$/i.test(metaName)) metaName = 'post.json';
  let textName = safeFileName(message.textFile || metaName.replace(/\.json$/i, '.txt'), 'post.txt');
  if (!/\.txt$/i.test(textName)) textName = metaName.replace(/\.json$/i, '.txt');
  const overwrite = message.overwrite === true;
  const mode = overwrite ? 'overwrite' : 'uniquify';
  const jsonPath = `${folder}/${metaName}`;
  const files = [{
    path: jsonPath,
    mode,
    content: JSON.stringify(meta, null, 2) + '\n',
  }];
  let textPath = null;
  if (message.includeText !== false) {
    try {
      const txt = buildPostText(meta);
      if (txt.trim()) {
        textPath = `${folder}/${textName}`;
        files.push({ path: textPath, mode, content: txt });
      }
    } catch {                                                                   }
  }

  const result = await helperWriteFiles(files);
  if (!result.ok) {
    return { ok: false, error: '保存 post.json 失败：' + (result.error || '本地 Helper 写入失败') };
  }
  const items = Array.isArray(result.files) ? result.files : [];
  const jsonItem = items.find((item) => item && item.requested === jsonPath);
  if (!jsonItem || !jsonItem.ok) {
    return { ok: false, error: '保存 post.json 失败：' + ((jsonItem && jsonItem.error) || 'Helper 未返回写入结果') };
  }
  const textItem = textPath ? items.find((item) => item && item.requested === textPath) : null;
  return {
    ok: true,
    folder,
    json: jsonItem.basename || metaName,
    text: textItem && textItem.ok ? (textItem.basename || textName) : null,
  };
}

                                                                        
                                                                         
                                                                        

const MAX_TILES = 200;
const TILE_SETTLE_MS = 130;
                                                                               
                                                                                
                                       
const TILE_OVERLAP = 2;
                                                                                
                                                                               
                                                                              
                                                                    
const SCROLL_LEAD = 2;

   
                                                                               
                                                                                 
                                                                                 
                                                                              
   
async function handleCapture(message, sender) {
  const tabId = sender && sender.tab && sender.tab.id;
  if (typeof tabId !== 'number') {
    return { ok: false, error: '无法确定当前标签页，请刷新页面后重试。' };
  }
  const region = sanitizeClip(message.region || message.clip);
  if (!region) return { ok: false, error: '截图区域无效，请刷新页面后重试。' };

  let scale = Number(message.scale);
  if (!Number.isFinite(scale) || scale <= 0) scale = 1;
  scale = Math.max(0.25, Math.min(4, scale));
  const longest = Math.max(region.width, region.height);
  if (longest * scale > MAX_DIMENSION) {
    scale = Math.floor((MAX_DIMENSION / longest) * 100) / 100;
  }
  if (scale < 0.25) {
    return { ok: false, error: '本帖内容过长，超出了一次截图可处理的尺寸。' };
  }

  const folder = sanitizeFolder(message.folder);
  const fileName = safeFileName(message.fileName, 'post.png');
  const target = { tabId };
  const tiles = [];
  let attached = false;

  try {
    await chrome.debugger.attach(target, '1.3');
    attached = true;
    await chrome.debugger.sendCommand(target, 'Page.enable');
    await chrome.debugger.sendCommand(target, 'Runtime.enable');

    const regionBottom = region.y + region.height;
    let nextTop = region.y;
    let guard = 0;

    while (nextTop < regionBottom - 0.25) {
      guard += 1;
      if (guard > MAX_TILES) throw new Error('帖子过长，截图分段过多');

      const scrollTop = Math.max(0, Math.floor(nextTop - SCROLL_LEAD));
      await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
        expression: `window.scrollTo({ left: 0, top: ${scrollTop}, behavior: 'instant' }); true`,
        returnByValue: true,
      });
                                                                                 
                                                
      await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
        expression: `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(true), ${TILE_SETTLE_MS}))))`,
        awaitPromise: true,
        returnByValue: true,
      });
      const metricsResult = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
        expression: `JSON.stringify({ sx: window.scrollX, sy: window.scrollY, vw: window.innerWidth, vh: window.innerHeight })`,
        returnByValue: true,
      });
      let metrics;
      try {
        metrics = JSON.parse((metricsResult && metricsResult.result && metricsResult.result.value) || '{}');
      } catch {
        throw new Error('无法读取截图位置');
      }
      if (![metrics.sx, metrics.sy, metrics.vw, metrics.vh].every(Number.isFinite) || metrics.vw < 40 || metrics.vh < 60) {
        throw new Error('无法读取截图位置');
      }

      const tileHeight = Math.max(120, Math.min(3000, Math.floor(metrics.vh) - 4));
      const sliceTop = Math.max(nextTop, metrics.sy);
      const sliceBottom = Math.min(regionBottom, sliceTop + tileHeight, metrics.sy + metrics.vh);
      if (sliceBottom <= sliceTop + 0.25) throw new Error('无法滚动到截图位置');

      const shot = await chrome.debugger.sendCommand(target, 'Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false,
        clip: { x: metrics.sx, y: metrics.sy, width: metrics.vw, height: metrics.vh, scale },
      });
      if (!shot || !shot.data) throw new Error('截图数据为空');

      tiles.push({
        data: shot.data,
        scrollX: metrics.sx,
        scrollY: metrics.sy,
        viewportW: metrics.vw,
        viewportH: metrics.vh,
        sliceTop,
        sliceBottom,
      });
      if (sliceBottom >= regionBottom - 0.25) break;
                                                                            
                                                                               
                                                                         
      nextTop = Math.max(sliceBottom - TILE_OVERLAP, nextTop + 1);
    }
  } catch (err) {
    return { ok: false, error: friendlyCaptureError(err) };
  } finally {
    if (attached) {
      try { await chrome.debugger.detach(target); } catch {                        }
    }
  }

  if (!tiles.length) return { ok: false, error: '没有截到任何内容，请刷新页面后重试。' };

  let stitched;
  try {
    stitched = await stitchTiles(tiles, region, scale);
  } catch (err) {
    return { ok: false, error: '拼接截图失败：' + ((err && err.message) || err) };
  }

  try {
    const dataUrl = 'data:image/png;base64,' + bytesToBase64(stitched.bytes);
    const saved = await downloadUrl(dataUrl, `${folder}/${fileName}`);
    const viewport = { width: tiles[0].viewportW, height: tiles[0].viewportH };
    const slices = tiles.map((tile) => ({
      top: Math.round((tile.sliceTop - region.y) * 100) / 100,
      bottom: Math.round((tile.sliceBottom - region.y) * 100) / 100,
    }));
    return {
      ok: true,
      folder,
      file: saved.basename,
      bytes: stitched.bytes.length,
      width: stitched.width,
      height: stitched.height,
      scale,
      tiles: tiles.length,
      viewport,
      slices,
      tileOverlap: tiles.length > 1 ? TILE_OVERLAP : 0,
      downloadId: saved.downloadId,
    };
  } catch (err) {
    return { ok: false, error: '截图已生成，但写入下载目录失败：' + err.message };
  }
}

async function stitchTiles(tiles, region, scale) {
  const outWidth = Math.max(1, Math.round(region.width * scale));
  const outHeight = Math.max(1, Math.round(region.height * scale));
  if (outWidth * outHeight > 268000000) throw new Error('截图尺寸过大');
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new Error('当前浏览器不支持离屏画布');
  }
  const canvas = new OffscreenCanvas(outWidth, outHeight);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布');

  for (const tile of tiles) {
    const bitmap = await createImageBitmap(new Blob([base64ToBytes(tile.data)], { type: 'image/png' }));
    try {
      const ratioX = bitmap.width / tile.viewportW;
      const ratioY = bitmap.height / tile.viewportH;
      const cropLeft = Math.max(region.x, tile.scrollX);
      const cropRight = Math.min(region.x + region.width, tile.scrollX + tile.viewportW);
      const cropTop = Math.max(tile.sliceTop, tile.scrollY);
      const cropBottom = Math.min(tile.sliceBottom, tile.scrollY + tile.viewportH);
      if (cropRight <= cropLeft || cropBottom <= cropTop) continue;

      const sx = (cropLeft - tile.scrollX) * ratioX;
      const sy = (cropTop - tile.scrollY) * ratioY;
      const sw = (cropRight - cropLeft) * ratioX;
      const sh = (cropBottom - cropTop) * ratioY;
      const destX = Math.round((cropLeft - region.x) * scale);
      const destY = Math.round((cropTop - region.y) * scale);
      const destRight = Math.round((cropRight - region.x) * scale);
      const destBottom = Math.round((cropBottom - region.y) * scale);
      ctx.drawImage(bitmap, sx, sy, sw, sh, destX, destY, Math.max(1, destRight - destX), Math.max(1, destBottom - destY));
    } finally {
      try { bitmap.close(); } catch {              }
    }
  }

  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const buffer = await blob.arrayBuffer();
  return { bytes: new Uint8Array(buffer), width: outWidth, height: outHeight };
}

function friendlyCaptureError(err) {
  const raw = err && err.message ? err.message : String(err || '');
  if (/already attached|another debugger|cannot attach|devtools|detached while|not attached/i.test(raw)) {
    return '无法开始截图：该标签页的开发者工具（F12）可能已打开，请关闭后重试。';
  }
  if (/no tab with id|tab.*closed|no target|target closed/i.test(raw)) {
    return '标签页已关闭或正在跳转，请稍候重试。';
  }
  if (/timeout|timed out/i.test(raw)) return '截图超时，请重试。';
  if (/Invalid parameters|clip|dimensions|size/i.test(raw)) {
    return '截图尺寸异常，请刷新页面后重试。';
  }
  return '截图失败：' + raw;
}

                                                                        
                                                                         
                                                                        

async function handleSaveImages(message) {
  const folder = sanitizeFolder(message.folder);
  const input = Array.isArray(message.images) ? message.images.slice(0, MAX_IMAGES) : [];
  if (!input.length) return { ok: true, folder, images: [], saved: 0, failed: 0 };

  const results = [];
  for (let i = 0; i < input.length; i += 1) {
    const image = input[i] || {};
    const index = Number.isInteger(image.index) && image.index > 0 ? image.index : i + 1;
    const originalUrl = isHttpUrl(image.originalUrl) ? image.originalUrl : null;
    const largeUrl = isHttpUrl(image.largeUrl) ? image.largeUrl : null;

                                                                                   
    const candidates = [];
    const push = (url, source) => {
      if (url && !candidates.some((c) => c.url === url)) candidates.push({ url, source });
    };
    if (message.original !== false) push(originalUrl, 'original');
    push(largeUrl, 'large');
    if (message.original !== false && candidates.length === 0) push(originalUrl, 'original');
    if (message.original === false && !largeUrl) push(originalUrl, 'original');

    let result = null;
    const errors = [];

    for (const candidate of candidates) {
      try {
        const got = await fetchImage(candidate.url);
        const saved = await downloadUrl(got.dataUrl, `${folder}/image_${index}.${got.ext}`);
        result = {
          ok: true,
          index,
          file: saved.basename,
          bytes: got.bytes,
          source: candidate.source,
        };
        break;
      } catch (err) {
        errors.push(err && err.message ? err.message : String(err));
      }
    }

                                                                                  
                                                                                 
    if (!result && candidates.length) {
      const fallback = candidates[0];
      try {
        const saved = await downloadUrl(fallback.url, `${folder}/image_${index}.${extFromUrl(fallback.url) || 'jpg'}`);
        if (saved.bytes == null || saved.bytes > 256) {
          result = {
            ok: true,
            index,
            file: saved.basename,
            bytes: saved.bytes,
            source: 'direct',
          };
        } else {
          errors.push('下载内容为空');
        }
      } catch (err) {
        errors.push(err && err.message ? err.message : String(err));
      }
    }

    results.push(result || {
      ok: false,
      index,
      error: errors[errors.length - 1] || '图片下载失败',
      errors,
    });
  }

  const saved = results.filter((r) => r.ok).length;
  return {
    ok: true,
    folder,
    images: results,
    saved,
    failed: results.length - saved,
  };
}

async function fetchImage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: 'include',
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!mime.startsWith('image/')) {
      throw new Error(`返回的不是图片（${mime || '未知类型'}）`);
    }
    const buffer = await response.arrayBuffer();
    if (!buffer.byteLength) throw new Error('图片内容为空');
    if (buffer.byteLength > 40 * 1024 * 1024) throw new Error('图片超过 40MB，已跳过');
    const ext = extFromMime(mime) || extFromUrl(url) || 'jpg';
    return {
      bytes: buffer.byteLength,
      mime,
      ext,
      dataUrl: `data:${mime};base64,${bytesToBase64(new Uint8Array(buffer))}`,
    };
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('下载超时');
    if (err instanceof TypeError) {
                                                                      
      throw new Error('网络请求失败（' + (err.message || 'Failed to fetch') + '）');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

                                                                        
                                                                         
                                                                        

async function handleSaveMeta(message) {
  const folder = sanitizeFolder(message.folder);
  if (!message.meta || typeof message.meta !== 'object') {
    return { ok: false, error: '缺少元数据' };
  }
  const meta = message.meta;
  meta.savedAt = new Date().toISOString();

  let jsonFile = null;
  try {
    const text = JSON.stringify(meta, null, 2) + '\n';
    const saved = await saveText(`${folder}/post.json`, text, 'application/json');
    jsonFile = saved.basename;
  } catch (err) {
    return { ok: false, error: '保存 post.json 失败：' + (err.message || err) };
  }

  let textFile = null;
  if (message.includeText !== false) {
    try {
      const txt = buildPostText(meta);
      if (txt.trim()) {
        const saved = await saveText(`${folder}/post.txt`, txt, 'text/plain');
        textFile = saved.basename;
      }
    } catch {
                                                                       
    }
  }
  return { ok: true, folder, json: jsonFile, text: textFile };
}

function languageLabel(code) {
  if (!code) return '';
  const raw = String(code).trim();
  const key = raw.toLowerCase();
  const map = {
    ja: '日本語', zh: '中文', 'zh-cn': '中文', 'zh-tw': '繁體中文', 'zh-hans': '中文', 'zh-hant': '繁體中文',
    en: 'English', pt: 'Português', ko: '한국어', es: 'Español', fr: 'Français', de: 'Deutsch', ru: 'Русский',
    ar: 'العربية', th: 'ไทย', vi: 'Tiếng Việt', id: 'Bahasa Indonesia', it: 'Italiano', tr: 'Türkçe',
    nl: 'Nederlands', pl: 'Polski', hi: 'हिन्दी', sv: 'Svenska',
  };
  return map[key] || map[key.split('-')[0]] || raw;
}

function buildPostText(meta) {
  const tweet = meta.tweet || {};
  const author = tweet.author || {};
  const text = tweet.text && typeof tweet.text === 'object'
    ? tweet.text
    : { original: typeof tweet.text === 'string' ? tweet.text : '', translated: null };
  const lines = [];
  const who = author.name
    ? `${author.name}${author.handle ? ` (@${author.handle})` : ''}`
    : author.handle ? `@${author.handle}` : '';
  if (who) lines.push(who);
  if (tweet.postedAtText || tweet.postedAt) lines.push(tweet.postedAtText || tweet.postedAt);
  if (tweet.url) lines.push(tweet.url);
  lines.push('');

  const originalLang = languageLabel(text.originalLanguage);
  lines.push(`【原文${originalLang ? ' · ' + originalLang : ''}】`);
  lines.push(text.original ? text.original : '（本帖没有文字内容）');

  if (text.translated) {
    lines.push('');
    const translatedLang = languageLabel(text.translatedLanguage);
    lines.push(`【译文${translatedLang ? ' · ' + translatedLang : ''}】`);
    lines.push(text.translated);
  }

  const files = [];
  if (meta.screenshot && meta.screenshot.file) files.push(meta.screenshot.file);
  for (const image of meta.images || []) {
    if (image.file) files.push(image.file);
  }
  for (const item of meta.media || []) {
    if (item.file) files.push(item.file);
    if (item.gifFile) files.push(item.gifFile);
  }
  if (files.length) {
    lines.push('');
    lines.push('已保存文件：');
    for (const file of files) lines.push('- ' + file);
  }
  return lines.join('\n').replace(/\n+$/, '') + '\n';
}

                                                                        
                                                                      
                                                                        

const AUTHOR_STORE_KEY = 'xpcAuthorsV2';

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanOneLine(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function stampForDisplay(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso || '');
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function describeHistoryEvent(event) {
  if (!event) return '';
  let text = '';
  if (event.type === 'first') {
    text = `首次记录：@${event.newHandle || '?'} · ${event.newName || '?'}`;
  } else {
    const handleChanged = event.oldHandle !== event.newHandle;
    const nameChanged = event.oldName !== event.newName;
    if (handleChanged && nameChanged) {
      text = `原 @${event.oldHandle || '?'} · ${event.oldName || '?'} → 现 @${event.newHandle || '?'} · ${event.newName || '?'}`;
    } else if (handleChanged) {
      text = `原 @${event.oldHandle || '?'} → 现 @${event.newHandle || '?'}（显示名：${event.newName || event.oldName || '?'}）`;
    } else if (nameChanged) {
      text = `显示名 原「${event.oldName || '?'}」→ 现「${event.newName || '?'}」（@${event.newHandle || event.oldHandle || '?'}）`;
    } else {
      text = '名称未变';
    }
  }
  const when = stampForDisplay(event.at);
  const post = event.postId ? `，采集帖子 ${event.postId} 时发现` : '';
  return `${text}（${when}${post}）`;
}

function buildAuthorTxt(record) {
  const lines = [];
  lines.push('X 帖子收藏助手 · 作者记录');
  lines.push('========================================');
  lines.push(`账号数字 ID：${record.id || '（未获取）'}`);
  lines.push(`当前 handle：@${record.handle || '?'}`);
  lines.push(`当前显示名：${record.name || '?'}`);
  lines.push(`作者目录：${record.dir}`);
  lines.push(`首次记录：${stampForDisplay(record.firstSeenAt)}`);
  lines.push(`最近采集：${stampForDisplay(record.lastSeenAt)}`);
  lines.push(`已采集帖子：${(record.posts || []).length} 篇`);
  if (record.legacy || !record.id) {
    lines.push('');
    lines.push('注意：该目录为旧式命名（未获取作者数字 ID），获取到数字 ID 后请以数字目录为准。');
  }
  lines.push('');
  lines.push('名称变更记录：');
  for (const event of record.history || []) lines.push('- ' + describeHistoryEvent(event));
  if (record.posts && record.posts.length) {
    lines.push('');
    lines.push('已采集帖子：');
    for (const post of [...record.posts].reverse()) {
      lines.push(`- ${post.id}${post.archiveOnly ? '（ZIP）' : ''}${post.url ? '  ' + post.url : ''}  （${stampForDisplay(post.at)}）`);
    }
  }
  return lines.join('\n') + '\n';
}

function buildAuthorIndex(store, base) {
  const records = Object.values(store || {})
    .filter((record) => record && record.base === base && typeof record.dir === 'string'
      && (record.dir === base || record.dir.startsWith(base + '/')))
    .sort((a, b) => String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')));

  const sections = records.map((record) => {
    const rel = record.dir === base ? '' : record.dir.slice(base.length + 1);
    const relPrefix = rel ? rel + '/' : '';
    const currentName = record.name || record.handle || '未命名作者';
    const isLegacy = record.legacy || !record.id;
    const historyRows = (record.history || []).map((event) => {
      const label = escapeHtml(describeHistoryEvent(event));
      const kind = event.type === 'first' ? 'first' : 'change';
      return `<li class="hist ${kind}"><span class="dot"></span><span>${label}</span></li>`;
    }).join('\n');
    const posts = [...(record.posts || [])].slice(-8).reverse().map((post) => {
      const archived = post.archiveOnly === true && typeof post.archiveHref === 'string' && post.archiveHref;
      const href = escapeHtml(archived ? post.archiveHref : `${relPrefix}${post.id}/`);
      return `<li><a href="${href}">帖子 ${escapeHtml(post.id)}${archived ? '（ZIP）' : ''}</a><span class="muted">${escapeHtml(stampForDisplay(post.at))}</span></li>`;
    }).join('\n');
    return `<section class="author" id="author-${escapeHtml(record.id || 'legacy')}">
  <div class="author-head">
    <div>
      <h2>${escapeHtml(currentName)} <span class="handle">@${escapeHtml(record.handle || '?')}</span></h2>
      <p class="meta">${isLegacy ? '旧式目录（未获取作者数字 ID）' : `账号数字 ID：<code>${escapeHtml(record.id)}</code>`} · 已采集 ${(record.posts || []).length} 篇 · 最近采集 ${escapeHtml(stampForDisplay(record.lastSeenAt))}</p>
    </div>
    <a class="filelink" href="${escapeHtml(`${relPrefix}author.txt`)}">author.txt</a>
  </div>
  <h3>名称变更记录</h3>
  <ul class="history">
    ${historyRows || '<li class="hist"><span class="dot"></span><span>（暂无记录）</span></li>'}
  </ul>
  ${posts ? `<h3>最近帖子</h3>\n  <ul class="posts">${posts}</ul>` : ''}
  <p class="dirline">目录：<code>${escapeHtml(record.dir)}/</code></p>
</section>`;
  }).join('\n');

  const now = stampForDisplay(new Date().toISOString());
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>作者索引 · X 帖子收藏助手</title>
<style>
  :root { color-scheme: light dark; --bg:#fff; --fg:#0f1419; --muted:#536471; --border:#e6ecf0; --card:#f7f9f9; --accent:#1d9bf0; --accent-soft:#e8f5fe; --ok:#00a86b; --code:#eef3f5; }
  @media (prefers-color-scheme: dark) { :root { --bg:#15202b; --fg:#f7f9f9; --muted:#8b98a5; --border:#38444d; --card:#1c2936; --accent:#1d9bf0; --accent-soft:rgba(29,155,240,.16); --ok:#00ba7c; --code:#263746; } }
  * { box-sizing:border-box; }
  body { margin:0; padding:28px 18px 44px; background:var(--bg); color:var(--fg); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif; line-height:1.55; }
  main { max-width:820px; margin:0 auto; }
  header.page { margin-bottom:20px; }
  h1 { margin:0 0 4px; font-size:24px; letter-spacing:.2px; }
  .page-sub { margin:0; color:var(--muted); font-size:13px; }
  .page-sub code { background:var(--code); padding:1px 5px; border-radius:4px; }
  .author { background:var(--card); border:1px solid var(--border); border-radius:16px; padding:16px 18px; margin:14px 0; }
  .author-head { display:flex; align-items:flex-start; justify-content:space-between; gap:14px; flex-wrap:wrap; }
  h2 { margin:0; font-size:18px; }
  h2 .handle { color:var(--muted); font-weight:500; font-size:14px; margin-left:4px; }
  .meta { margin:4px 0 0; color:var(--muted); font-size:12.5px; }
  .meta code, .dirline code { background:var(--code); padding:1px 5px; border-radius:4px; font-family:Consolas,"Cascadia Code",monospace; font-size:12px; }
  h3 { margin:14px 0 6px; font-size:12px; color:var(--muted); letter-spacing:.4px; font-weight:700; }
  ul { list-style:none; margin:0; padding:0; }
  .history li { display:flex; gap:8px; font-size:13px; padding:3px 0; }
  .history .dot { flex:0 0 8px; width:8px; height:8px; margin-top:6px; border-radius:50%; background:var(--muted); }
  .history li.first .dot { background:var(--accent); }
  .history li.change .dot { background:var(--ok); }
  .posts li { display:flex; justify-content:space-between; gap:10px; padding:4px 0; font-size:13px; border-top:1px dashed var(--border); }
  .posts li:first-child { border-top:none; }
  a { color:var(--accent); text-decoration:none; }
  a:hover { text-decoration:underline; }
  .muted { color:var(--muted); font-size:12px; white-space:nowrap; }
  .filelink { flex:none; border:1px solid var(--border); background:var(--bg); border-radius:999px; padding:4px 10px; font-size:12px; font-weight:600; }
  .dirline { margin:12px 0 0; color:var(--muted); font-size:12px; word-break:break-all; }
  .empty { padding:26px; text-align:center; color:var(--muted); border:1px dashed var(--border); border-radius:16px; }
  footer { margin-top:24px; color:var(--muted); font-size:12px; text-align:center; }
</style>
</head>
<body>
<main>
  <header class="page">
    <h1>作者索引</h1>
    <p class="page-sub">X 帖子收藏助手 · 更新于 ${escapeHtml(now)} · 作者目录固定为账号数字 ID，handle / 显示名的变化会记录在下方。</p>
  </header>
  ${records.length ? sections : '<div class="empty">还没有作者记录。去 X 帖子操作栏点一次「一键收藏」吧。</div>'}
  <footer>真实目录名 = 账号数字 ID；在资源管理器里按数字查找。共 ${records.length} 位作者。</footer>
</main>
</body>
</html>
`;
}

async function prepareAuthorUpdate(message) {
  const base = sanitizeFolder(message.base || '');
  const dir = sanitizeFolder(message.dir || '');
  if (!dir || !(dir === base || dir.startsWith(base + '/'))) {
    return { ok: false, error: '作者目录无效' };
  }
  const authorId = message.authorId && /^\d{5,25}$/.test(String(message.authorId)) ? String(message.authorId) : null;
  const legacy = !authorId || message.legacy === true;
  const handle = cleanOneLine(message.handle) || null;
  const name = cleanOneLine(message.name) || null;
  const postId = message.postId ? String(message.postId) : null;
  const at = new Date().toISOString();

  let store = {};
  try {
    const stored = await chrome.storage.local.get(AUTHOR_STORE_KEY);
    store = stored && typeof stored[AUTHOR_STORE_KEY] === 'object' && stored[AUTHOR_STORE_KEY] ? stored[AUTHOR_STORE_KEY] : {};
  } catch {                                                }

  const key = legacy ? `${base}|legacy|${dir}` : `${base}|${authorId}`;
  const previous = store[key] || null;
  const record = previous ? { ...previous } : {
    key, base, dir, legacy, id: authorId,
    handle: handle || null, name: name || null,
    firstSeenAt: at, lastSeenAt: at,
    posts: [], history: [],
  };
  if (!Array.isArray(record.history)) record.history = [];
  if (!Array.isArray(record.posts)) record.posts = [];

  record.key = key;
  record.base = base;
  record.dir = dir;
  record.legacy = legacy;
  record.id = authorId;
  record.lastSeenAt = at;
  if (!record.firstSeenAt) record.firstSeenAt = at;
  if (postId) {
    let postEntry = record.posts.find((post) => String(post.id) === postId);
    if (!postEntry) {
      postEntry = { id: postId, at, url: message.postUrl || null };
      record.posts.push(postEntry);
    }
    const archiveHref = typeof message.archiveHref === 'string' ? message.archiveHref.trim() : '';
    const archiveHrefSafe = archiveHref && !archiveHref.startsWith('/') && !archiveHref.includes('\\')
      && !archiveHref.split('/').some((part) => !part || part === '.' || part === '..');
    if (message.archiveOnly === true && archiveHrefSafe) {
      postEntry.archiveOnly = true;
      postEntry.archiveHref = archiveHref;
    } else {
      delete postEntry.archiveOnly;
      delete postEntry.archiveHref;
    }
  }

  const changedHandle = !!handle && handle !== record.handle;
  const changedName = !!name && name !== record.name;
  if (!record.history.length) {
    record.history.push({
      type: 'first', at, postId,
      oldHandle: null, oldName: null,
      newHandle: handle || record.handle || null,
      newName: name || record.name || null,
    });
    if (handle) record.handle = handle;
    if (name) record.name = name;
  } else if (changedHandle || changedName) {
    record.history.push({
      type: 'change', at, postId,
      oldHandle: record.handle || null,
      oldName: record.name || null,
      newHandle: handle || record.handle || null,
      newName: name || record.name || null,
    });
    if (handle) record.handle = handle;
    if (name) record.name = name;
  }

  store[key] = record;
                                                    
  const keys = Object.keys(store);
  if (keys.length > 400) {
    keys.sort((a, b) => String(store[a].lastSeenAt || '').localeCompare(String(store[b].lastSeenAt || '')));
    for (const oldKey of keys.slice(0, keys.length - 400)) delete store[oldKey];
  }

  try {
    await chrome.storage.local.set({ [AUTHOR_STORE_KEY]: store });
  } catch (err) {
    return { ok: false, error: '保存作者记录失败：' + ((err && err.message) || err) };
  }

  let files;
  try {
    files = [
      { path: `${record.dir}/author.txt`, mode: 'overwrite', mime: 'text/plain', content: buildAuthorTxt(record) },
      { path: `${base}/作者索引.html`, mode: 'overwrite', mime: 'text/html', content: buildAuthorIndex(store, base) },
    ];
  } catch (err) {
    return { ok: false, error: '生成作者索引失败：' + ((err && err.message) || err) };
  }

  return {
    ok: true,
    base,
    files,
    info: {
      id: authorId,
      handle: record.handle,
      name: record.name,
      changed: changedHandle || changedName,
      historyVersion: record.history.length,
    },
  };
}

async function handleTouchAuthor(message) {
  const prep = await prepareAuthorUpdate(message);
  if (!prep.ok) return prep;
  const errors = [];
  for (const file of prep.files) {
    try {
      await saveText(file.path, file.content, file.mime, { conflictAction: 'overwrite' });
    } catch (err) {
      errors.push(`${file.path.split('/').pop()}：` + ((err && err.message) || err));
    }
  }
  return { ok: true, ...prep.info, errors };
}

async function handleHelperTouchAuthor(message) {
  const prep = await prepareAuthorUpdate(message);
  if (!prep.ok) return prep;
  const errors = [];
  const result = await helperWriteFiles(prep.files);
  if (!result.ok) {
    errors.push(result.error || '本地 Helper 写入失败');
  } else {
    const items = Array.isArray(result.files) ? result.files : [];
    for (const file of prep.files) {
      const item = items.find((entry) => entry && entry.requested === file.path);
      if (!item || !item.ok) {
        errors.push(`${file.path.split('/').pop()}：` + ((item && item.error) || 'Helper 未返回写入结果'));
      }
    }
  }
  return { ok: true, ...prep.info, errors };
}

                                                                        
                                                                         
                                                                        

async function downloadUrl(url, filename, options = {}) {
  let id;
  const conflictAction = options && options.conflictAction === 'overwrite' ? 'overwrite' : 'uniquify';
  try {
    id = await chrome.downloads.download({
      url,
      filename,
      conflictAction,
      saveAs: false,
    });
  } catch (err) {
    throw new Error('浏览器拒绝了下载：' + (err && err.message ? err.message : err));
  }
  if (typeof id !== 'number') throw new Error('下载未能开始');

  const started = Date.now();
  let item = null;
  while (Date.now() - started < DOWNLOAD_TIMEOUT_MS) {
    const found = await chrome.downloads.search({ id });
    item = found && found[0];
    if (item && item.state !== 'in_progress') break;
    await sleep(120);
  }
  if (!item || item.state === 'in_progress') {
    try { await chrome.downloads.cancel(id); } catch {              }
    throw new Error('写入下载目录超时');
  }
  if (item.state !== 'complete') {
    throw new Error('下载失败：' + (item.error || '未知错误'));
  }
  const actualPath = item.filename || filename;
  const basename = actualPath.split(/[\\/]/).pop() || filename;
  return {
    downloadId: id,
    basename,
    bytes: typeof item.fileSize === 'number' && item.fileSize >= 0 ? item.fileSize : null,
  };
}

async function saveText(filename, text, mime, options = {}) {
  const bytes = new TextEncoder().encode(text);
  const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
  return downloadUrl(dataUrl, filename, options);
}

                                                                        
                                                                         
                                                                        

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value);
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function pngSize(bytes) {
  try {
    if (bytes.length < 24) return { width: null, height: null };
                                                                                 
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return { width: width || null, height: height || null };
  } catch {
    return { width: null, height: null };
  }
}

function extFromMime(mime) {
  const map = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/bmp': 'bmp',
    'image/svg+xml': 'svg',
  };
  return map[mime] || null;
}

function extFromUrl(url) {
  try {
    const u = new URL(url);
    const format = (u.searchParams.get('format') || '').toLowerCase();
    if (/^(jpg|jpeg|png|webp|gif|avif|bmp)$/.test(format)) return format === 'jpeg' ? 'jpg' : format;
    const match = u.pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (match && /^(jpg|jpeg|png|webp|gif|avif|bmp)$/i.test(match[1])) {
      return match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    }
  } catch {              }
  return null;
}

function sanitizeClip(clip) {
  if (!clip || typeof clip !== 'object') return null;
  const x = Number(clip.x);
  const y = Number(clip.y);
  const width = Number(clip.width);
  const height = Number(clip.height);
  if (![x, y, width, height].every(Number.isFinite)) return null;
  if (x < 0 || y < 0 || width < 20 || height < 20) return null;
  if (width > 20000 || height > 60000) return null;
  return { x, y, width, height };
}

function sanitizeSegment(segment) {
  let s = String(segment == null ? '' : segment)
    .replace(/[\u0000-\u001F<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (s === '.' || s === '..') s = '_';
  if (s.length > 80) s = s.slice(0, 80).replace(/[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s = '_' + s;
  return s;
}

function sanitizeFolder(input) {
  const raw = String(input == null ? '' : input).replace(/\\/g, '/').trim();
  const segments = raw.split('/').map(sanitizeSegment).filter(Boolean).slice(0, 6);
  return segments.length ? segments.join('/') : 'X-Post-Captures';
}

function safeFileName(name, fallback) {
  const base = String(name == null ? '' : name).replace(/\\/g, '/').split('/').pop() || fallback;
  const cleaned = base
    .replace(/[\u0000-\u001F<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  return cleaned || fallback;
}

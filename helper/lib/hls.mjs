   
                                                                             
                                        
  
                                                   
                                                                          
                                                                             
                                                                                 
                                                                           
                                                                
  
         
                                                                            
                                                                              
                                                                           
                                                                         
                                                                                
                                                                            
                                                                               
                                                                             
                                                        
                                                                              
                                                                                
                                                                          
                                                                           
  
          
                                                                     
                                                                               
                                                                              
                                                                           
                                                                  
  
                             
                                                                         
                                                                              
                                                                           
                      
   
import fs from 'node:fs';
import path from 'node:path';
import {
  PathValidationError,
  validateFolder,
  resolveInsideRoot,
  friendlyFsError,
} from './paths.mjs';
import {
  JobError,
  errorMessage,
  firstLine,
  isPlainObject,
  looksLikeBrowserGone,
  sleep,
} from './util.mjs';
import {
  resolveFfmpeg,
  runFfmpeg,
  FfmpegError,
  FfmpegTimeoutError,
  describeFfmpegSource,
} from './ffmpeg.mjs';
import {
  HLS_ALLOWED_HOSTS,
  validateHlsPlaylistUrl,
  parseMasterPlaylist,
  selectMasterTracks,
  parseMediaPlaylist,
  isMasterPlaylist,
  resolveAllowedHlsUrl,
} from './hls-playlist.mjs';

const MAX_HLS_ITEMS = 20;
const MAX_HLS_CANDIDATES = 8;
const HLS_JOB_BUDGET_MS = 600000;
const HLS_FETCH_TIMEOUT_MS = 60000;
const HLS_MUX_TIMEOUT_MS = 180000;
const HLS_MAX_BYTES = 600 * 1024 * 1024;
const HLS_MAX_OUTPUT_BYTES = 600 * 1024 * 1024;
const HLS_MAX_RESOURCE_BYTES = 64 * 1024 * 1024;
const HLS_MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const HLS_MAX_KEY_BYTES = 1024;
const SETUP_URL = 'https://x.com/robots.txt';
const SETUP_HOST = 'x.com';
const SETUP_TIMEOUT_MS = 20000;
const HEARTBEAT_MS = 15000;
const ALLOWED_HOST_SET = new Set(HLS_ALLOWED_HOSTS);

function timeoutError(message = 'HLS 资源读取超时') {
  const err = new Error(message);
  err.name = 'TimeoutError';
  return err;
}

function sizeError(message) {
  const err = new Error(message);
  err.name = 'SizeLimitError';
  return err;
}

async function withTimeoutReject(promise, ms) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(timeoutError()), Math.max(1, Number(ms) || 1));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function positiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function normalizeType(item) {
  return item && typeof item === 'object' && item.type === 'gif' ? 'gif' : 'video';
}

function normalizeIndex(item, position) {
  const raw = item && typeof item === 'object' ? Number(item.index) : Number.NaN;
  return Number.isInteger(raw) && raw > 0 && raw <= 999999999 ? raw : position + 1;
}

function validateHlsRequest(body) {
  if (!isPlainObject(body)) throw new JobError('请求体必须是 JSON 对象。');
  let folder;
  try {
    folder = validateFolder(body.folder);
  } catch (err) {
    if (err instanceof PathValidationError) throw new JobError(err.message);
    throw err;
  }
  if (!Array.isArray(body.items)) throw new JobError('items 必须是数组。');
  if (body.items.length > MAX_HLS_ITEMS) throw new JobError(`items 数量过多（最多 ${MAX_HLS_ITEMS} 个）。`);
  return { folder, items: body.items };
}

function normalizeItem(raw, position) {
  const rawVariants = Array.isArray(raw.hlsVariants) ? raw.hlsVariants.slice(0, 24) : [];
  return {
    index: normalizeIndex(raw, position),
    type: normalizeType(raw),
    hlsVariants: rawVariants,
    width: positiveNumber(raw.width),
    height: positiveNumber(raw.height),
    durationMs: positiveNumber(raw.durationMs),
  };
}

function buildCandidates(item) {
  const errors = [];
  const candidates = [];
  const seen = new Set();
  for (const raw of item.hlsVariants) {
    const rawUrl = typeof raw === 'string' ? raw : (raw && typeof raw.url === 'string' ? raw.url : '');
    if (!rawUrl.trim()) {
      errors.push('HLS 播放列表地址为空');
      continue;
    }
    let url;
    try {
      url = validateHlsPlaylistUrl(rawUrl);
    } catch (err) {
      errors.push(errorMessage(err));
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    const bitrateRaw = raw && typeof raw === 'object' ? Number(raw.bitrate) : NaN;
    candidates.push({
      url,
      bitrate: Number.isFinite(bitrateRaw) && bitrateRaw > 0 ? Math.round(bitrateRaw) : 0,
    });
    if (candidates.length >= MAX_HLS_CANDIDATES) break;
  }
  return { candidates, errors };
}

                                                                        
                                                                         
                                                                        

function splitUniqueName(basename) {
  const dot = basename.lastIndexOf('.');
  if (dot <= 0) return { stem: basename, ext: '' };
  return { stem: basename.slice(0, dot), ext: basename.slice(dot) };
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

async function hasMp4Header(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return bytesRead >= 8 && header.toString('ascii', 4, 8) === 'ftyp';
  } finally {
    try { await handle.close(); } catch {              }
  }
}

                                                                        
                                                                         
                                                                        

async function installHlsRouteGuard(page) {
  await page.route('**/*', async (route) => {
    try {
      const url = new URL(route.request().url());
      const host = url.hostname.toLowerCase();
      if (url.protocol === 'https:' && (ALLOWED_HOST_SET.has(host) || host === SETUP_HOST)) {
        await route.continue();
        return;
      }
      await route.abort('blockedbyclient');
    } catch {
      try { await route.abort('failed'); } catch {                                }
    }
  });
}

async function createHlsPage(context, logger) {
  let page = null;
  try {
    page = await context.newPage();
    try {
      page.setDefaultTimeout(HLS_FETCH_TIMEOUT_MS);
      page.setDefaultNavigationTimeout(SETUP_TIMEOUT_MS);
    } catch {
                    
    }
    await installHlsRouteGuard(page);
    try {
      await page.goto(SETUP_URL, { waitUntil: 'domcontentloaded', timeout: SETUP_TIMEOUT_MS });
    } catch (err) {
      if (looksLikeBrowserGone(err)) throw err;
      logger.warn(`HLS 页面初始化未完成（将继续尝试空白页请求）：${firstLine(errorMessage(err), 180)}`);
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

function normalizeFetchError(err) {
  if (looksLikeBrowserGone(err)) return err;
  if (err && ['TimeoutError', 'SizeLimitError', 'HlsPlaylistError'].includes(err.name)) return err;
  const raw = errorMessage(err)
    .replace(/^page\.evaluate:\s*(?:Error:\s*)?/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/超过 \d+(?:MB|KB)|超过上限/.test(raw)) return sizeError(raw);
  return new Error(raw || 'HLS 资源读取失败');
}

   
                                                                        
                                                                              
                                                       
   
function createBrowserHlsFetcher(page) {
  async function fetchText(url, { timeoutMs, maxBytes }) {
    const target = resolveAllowedHlsUrl(url);
    const evaluation = page.evaluate(async ({ url: fetchUrl, limit }) => {
      const response = await fetch(fetchUrl, { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const lengthHeader = response.headers.get('content-length');
      if (lengthHeader && Number(lengthHeader) > limit) {
        try { await response.body?.cancel?.(); } catch {              }
        throw new Error(`播放列表超过 ${Math.floor(limit / 1024)}KB 上限`);
      }
      const text = await response.text();
      const bytes = new TextEncoder().encode(text).byteLength;
      if (bytes > limit) throw new Error(`播放列表超过 ${Math.floor(limit / 1024)}KB 上限`);
      return {
        text,
        bytes,
        finalUrl: response.url,
        mime: (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(),
      };
    }, { url: target, limit: maxBytes });
    evaluation.catch(() => {});
    let result;
    try {
      result = await withTimeoutReject(evaluation, timeoutMs);
    } catch (err) {
      throw normalizeFetchError(err);
    }
    const finalUrl = validateHlsPlaylistUrl(result.finalUrl || target);
    return { text: result.text, finalUrl, bytes: result.bytes, mime: result.mime };
  }

  async function fetchBinary(url, { timeoutMs, maxBytes }) {
    const target = resolveAllowedHlsUrl(url);
    const evaluation = page.evaluate(async ({ url: fetchUrl, limit }) => {
      const response = await fetch(fetchUrl, { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const lengthHeader = response.headers.get('content-length');
      if (lengthHeader && Number(lengthHeader) > limit) {
        try { await response.body?.cancel?.(); } catch {              }
        throw new Error(`资源超过 ${Math.floor(limit / 1048576)}MB 上限`);
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > limit) {
        throw new Error(`资源超过 ${Math.floor(limit / 1048576)}MB 上限`);
      }
      let binary = '';
      const bytes = new Uint8Array(buffer);
      const step = 0x8000;
      for (let i = 0; i < bytes.length; i += step) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
      }
      return {
        bytes: buffer.byteLength,
        base64: btoa(binary),
        finalUrl: response.url,
        mime: (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(),
      };
    }, { url: target, limit: maxBytes });
    evaluation.catch(() => {});
    let result;
    try {
      result = await withTimeoutReject(evaluation, timeoutMs);
    } catch (err) {
      throw normalizeFetchError(err);
    }
    const finalUrl = resolveAllowedHlsUrl(result.finalUrl || target);
    const buffer = Buffer.from(typeof result.base64 === 'string' ? result.base64 : '', 'base64');
    const expected = Number(result.bytes);
    if (!Number.isFinite(expected) || expected !== buffer.length) {
      throw new Error('HLS 资源字节数与响应不一致');
    }
    return { bytes: buffer, finalUrl, mime: result.mime };
  }

  return { fetchText, fetchBinary };
}

function isNonRetryableFetchError(err) {
  if (looksLikeBrowserGone(err)) return true;
  if (err && ['TimeoutError', 'SizeLimitError', 'HlsPlaylistError'].includes(err.name)) return true;
  return /\bHTTP 4\d\d\b/.test(errorMessage(err));
}

async function fetchTextWithRetry(fetcher, url, { deadline, maxBytes, label, logger }) {
  let last = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 1000) {
      last = timeoutError();
      break;
    }
    try {
      return await fetcher.fetchText(url, {
        timeoutMs: Math.min(HLS_FETCH_TIMEOUT_MS, remaining),
        maxBytes,
      });
    } catch (err) {
      if (looksLikeBrowserGone(err)) throw err;
      last = err;
      if (attempt < 2 && !isNonRetryableFetchError(err) && deadline - Date.now() > 2500) {
        logger.warn(`读取 HLS ${label}失败，稍后重试一次：${firstLine(errorMessage(err), 180)}`);
        await sleep(450);
        continue;
      }
      break;
    }
  }
  const error = last || timeoutError();
  if (looksLikeBrowserGone(error)) throw error;
  throw new Error(`读取 HLS ${label}失败：${firstLine(errorMessage(error), 300)}`);
}

async function fetchBinaryWithRetry(fetcher, url, { deadline, maxBytes, label, logger }) {
  let last = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 1000) {
      last = timeoutError();
      break;
    }
    try {
      return await fetcher.fetchBinary(url, {
        timeoutMs: Math.min(HLS_FETCH_TIMEOUT_MS, remaining),
        maxBytes,
      });
    } catch (err) {
      if (looksLikeBrowserGone(err)) throw err;
      last = err;
      if (attempt < 2 && !isNonRetryableFetchError(err) && deadline - Date.now() > 2500) {
        logger.warn(`下载 HLS ${label}失败，稍后重试一次：${firstLine(errorMessage(err), 180)}`);
        await sleep(450);
        continue;
      }
      break;
    }
  }
  const error = last || timeoutError();
  if (looksLikeBrowserGone(error)) throw error;
  throw new Error(`下载 HLS ${label}失败：${firstLine(errorMessage(error), 300)}`);
}

                                                                        
                                                                         
                                                                        

const RESOURCE_LABELS = Object.freeze({
  segment: '分片',
  init: '初始化段',
  key: '密钥',
});

async function downloadMediaResources({
  resources,
  prefixLabel,
  tempRoot,
  fetcher,
  logger,
  deadline,
  state,
  maxTotalBytes,
}) {
  for (let i = 0; i < resources.length; i += 1) {
    if (deadline - Date.now() <= 2500) throw timeoutError('HLS 作业达到总时长上限');
    const resource = resources[i];
    const label = RESOURCE_LABELS[resource.kind] || '资源';
    const remaining = maxTotalBytes - state.bytes;
    if (remaining <= 0) {
      throw sizeError(`HLS 下载总量超过 ${Math.round(maxTotalBytes / 1048576)}MB 上限`);
    }
    let maxBytes = Math.min(HLS_MAX_RESOURCE_BYTES, remaining);
    if (resource.kind === 'key') maxBytes = Math.min(HLS_MAX_KEY_BYTES, remaining);
    const fetched = await fetchBinaryWithRetry(fetcher, resource.url, {
      deadline,
      maxBytes,
      label,
      logger,
    });
    const bytes = fetched.bytes;
    if (!bytes || !bytes.length) throw new Error(`HLS ${label}为空：${resource.localFile}`);
    if (resource.kind === 'key' && bytes.length !== 16) {
      throw new Error(`AES-128 密钥长度不是 16 字节（实际 ${bytes.length} 字节）`);
    }
    const dest = path.join(tempRoot, ...resource.localFile.split('/'));
    try {
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      await fs.promises.writeFile(dest, bytes, { flag: 'wx' });
    } catch (err) {
      throw new Error(`写入 HLS ${label}失败（${resource.localFile}）：${friendlyFsError(err)}`);
    }
    state.bytes += bytes.length;
    if (state.bytes > maxTotalBytes) {
      throw sizeError(`HLS 下载总量超过 ${Math.round(maxTotalBytes / 1048576)}MB 上限`);
    }
    if (i === 0 || (i + 1) % 20 === 0 || i === resources.length - 1) {
      logger.info(`HLS ${prefixLabel}下载中：${i + 1}/${resources.length} 个资源，累计 ${(state.bytes / 1048576).toFixed(1)}MB…`);
    }
  }
}

function buildFfmpegArgs(localVideo, localAudio, output) {
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];
                                                                                
                                                                               
                                                                    
  if (localAudio) {
    args.push(
      '-allowed_extensions', 'ALL', '-i', localVideo,
      '-allowed_extensions', 'ALL', '-i', localAudio,
      '-map', '0:v:0', '-map', '1:a:0',
    );
  } else {
    args.push('-allowed_extensions', 'ALL', '-i', localVideo, '-map', '0:v:0', '-map', '0:a?');
  }
  args.push(
    '-c', 'copy',
    '-movflags', '+faststart',
    '-max_muxing_queue_size', '4096',
    '-f', 'mp4',
    output,
  );
  return args;
}

   
                                                             
  
                                                                             
                                                                             
                                                        
   
export async function runHlsPipeline({
  item,
  candidateUrl,
  fetcher,
  absFolder,
  ffmpegPath,
  logger,
  deadline,
  maxTotalBytes = HLS_MAX_BYTES,
}) {
  const index = item.index;
  const type = item.type === 'gif' ? 'gif' : 'video';
  const targetName = `${type}_${index}.mp4`;
  const errors = [];
  let tempRoot = null;
  let videoSegments = 0;
  let audioSegments = 0;
  let videoPlaylistUrl = null;
  let audioPlaylistUrl = null;
  let width = item.width ?? null;
  let height = item.height ?? null;
  let bitrate = null;

  try {
    tempRoot = await fs.promises.mkdtemp(path.join(absFolder, `.xpc-hls-${index}-`));
    const top = await fetchTextWithRetry(fetcher, candidateUrl, {
      deadline,
      maxBytes: HLS_MAX_PLAYLIST_BYTES,
      label: '主播放列表',
      logger,
    });
    const state = { bytes: 0 };
    let video;
    let audio = null;

    if (isMasterPlaylist(top.text)) {
      const master = parseMasterPlaylist(top.text, top.finalUrl);
      const tracks = selectMasterTracks(master);
      video = tracks.video;
      audio = tracks.audio;
      width = video.width || width;
      height = video.height || height;
      bitrate = video.bandwidth || null;
      logger.info(
        `HLS 选择：index=${index}，视频=${video.width || '?'}x${video.height || '?'}`
        + `（BANDWIDTH=${video.bandwidth || '未知'}），`
        + `音频=${audio ? `${audio.groupId || audio.name || '独立音轨'}（估算 ${audio.bitrate || '未知'}bps）` : '视频内/无独立音轨'}`,
      );
      const videoText = await fetchTextWithRetry(fetcher, video.url, {
        deadline,
        maxBytes: HLS_MAX_PLAYLIST_BYTES,
        label: '视频播放列表',
        logger,
      });
      const videoPlaylist = parseMediaPlaylist(videoText.text, videoText.finalUrl, { prefix: 'video' });
      videoSegments = videoPlaylist.segmentCount;
      videoPlaylistUrl = videoText.finalUrl;
      logger.info(`HLS 视频列表：${videoPlaylist.segmentCount} 个分片，${Math.round(videoPlaylist.durationSeconds * 1000) / 1000} 秒；开始下载…`);
      await downloadMediaResources({
        resources: videoPlaylist.resources,
        prefixLabel: '视频',
        tempRoot,
        fetcher,
        logger,
        deadline,
        state,
        maxTotalBytes,
      });
      await fs.promises.writeFile(path.join(tempRoot, 'video.m3u8'), videoPlaylist.localPlaylist, 'utf8');

      if (audio && audio.url) {
        const audioText = await fetchTextWithRetry(fetcher, audio.url, {
          deadline,
          maxBytes: HLS_MAX_PLAYLIST_BYTES,
          label: '音频播放列表',
          logger,
        });
        const audioPlaylist = parseMediaPlaylist(audioText.text, audioText.finalUrl, { prefix: 'audio' });
        audioSegments = audioPlaylist.segmentCount;
        audioPlaylistUrl = audioText.finalUrl;
        logger.info(`HLS 音频列表：${audioPlaylist.segmentCount} 个分片，${Math.round(audioPlaylist.durationSeconds * 1000) / 1000} 秒；开始下载…`);
        await downloadMediaResources({
          resources: audioPlaylist.resources,
          prefixLabel: '音频',
          tempRoot,
          fetcher,
          logger,
          deadline,
          state,
          maxTotalBytes,
        });
        await fs.promises.writeFile(path.join(tempRoot, 'audio.m3u8'), audioPlaylist.localPlaylist, 'utf8');
      }
    } else {
      const videoPlaylist = parseMediaPlaylist(top.text, top.finalUrl, { prefix: 'video' });
      videoSegments = videoPlaylist.segmentCount;
      videoPlaylistUrl = top.finalUrl;
      logger.info(`HLS 单一播放列表：${videoPlaylist.segmentCount} 个分片，${Math.round(videoPlaylist.durationSeconds * 1000) / 1000} 秒；开始下载…`);
      await downloadMediaResources({
        resources: videoPlaylist.resources,
        prefixLabel: '视频',
        tempRoot,
        fetcher,
        logger,
        deadline,
        state,
        maxTotalBytes,
      });
      await fs.promises.writeFile(path.join(tempRoot, 'video.m3u8'), videoPlaylist.localPlaylist, 'utf8');
    }

    const localVideo = path.join(tempRoot, 'video.m3u8');
    const localAudio = audioPlaylistUrl ? path.join(tempRoot, 'audio.m3u8') : null;
    const mergedPath = path.join(tempRoot, 'merged.mp4');
    const remaining = deadline - Date.now();
    if (remaining <= 1500) throw timeoutError('HLS 作业达到总时长上限');
    logger.info(`HLS ffmpeg 合并开始：index=${index}，已下载 ${(state.bytes / 1048576).toFixed(1)}MB，` + (localAudio ? '独立音频轨 + 视频轨' : '单输入（视频内音频或静音）'));
    try {
      await runFfmpeg(ffmpegPath, buildFfmpegArgs(localVideo, localAudio, mergedPath), {
        timeoutMs: Math.min(HLS_MUX_TIMEOUT_MS, remaining),
        cwd: tempRoot,
      });
    } catch (err) {
      if (err instanceof FfmpegTimeoutError) {
        throw new Error(`HLS ffmpeg 合并超时：${firstLine(errorMessage(err), 220)}`);
      }
      if (err instanceof FfmpegError) {
        throw new Error(`HLS ffmpeg 合并失败：${firstLine(errorMessage(err), 400)}`);
      }
      throw err;
    }
    let stat;
    try {
      stat = await fs.promises.stat(mergedPath);
    } catch (err) {
      throw new Error(`HLS 合并后找不到输出文件：${friendlyFsError(err)}`);
    }
    if (!stat.isFile() || stat.size <= 0) throw new Error('HLS 合并输出为空');
    if (stat.size > HLS_MAX_OUTPUT_BYTES) {
      throw sizeError(`HLS 合并后的 MP4 超过 ${Math.round(HLS_MAX_OUTPUT_BYTES / 1048576)}MB 上限（实际 ${(stat.size / 1048576).toFixed(1)}MB）`);
    }
    if (!(await hasMp4Header(mergedPath))) throw new Error('HLS 合并输出不是有效的 MP4 文件');
    const finalFile = await finalizeTempFile(absFolder, mergedPath, targetName);
    logger.info(
      `HLS 合并完成：${finalFile.basename}（index=${index}，视频分片=${videoSegments}，音频分片=${audioSegments}，`
      + `下载=${(state.bytes / 1048576).toFixed(1)}MB，输出=${(stat.size / 1048576).toFixed(1)}MB）`,
    );
    return {
      ok: true,
      index,
      type,
      file: finalFile.basename,
      bytes: stat.size,
      source: 'hls',
      transport: 'browser-hls+ffmpeg',
      bitrate: bitrate || null,
      sourceUrl: videoPlaylistUrl,
      audioSourceUrl: audioPlaylistUrl,
      width,
      height,
      videoSegments,
      audioSegments,
    };
  } catch (err) {
    if (looksLikeBrowserGone(err)) throw err;
    const message = firstLine(err && err.message ? err.message : String(err || 'HLS 下载/合并失败'), 500);
    errors.push(message);
    return { ok: false, index, type, error: message, errors };
  } finally {
    if (tempRoot) {
      try {
        await fs.promises.rm(tempRoot, { recursive: true, force: true });
      } catch (err) {
        logger.warn(`清理 HLS 临时目录失败：${firstLine(errorMessage(err), 180)}`);
      }
    }
  }
}

                                                                        
                                                                         
                                                                        

   
                                                          
                                               
   
export function createHlsJob({ config, browserManager, logger }) {
  return async function hlsJob(body) {
    const startedAt = Date.now();
    let browserLease = false;
    try {
      const req = validateHlsRequest(body);
      const { folder, items } = req;
      if (!items.length) return { ok: true, folder, hls: [], saved: 0, failed: 0 };

      let ffmpeg;
      try {
        ffmpeg = resolveFfmpeg(config);
      } catch (err) {
        throw new JobError(`HLS 合并不可用：${errorMessage(err)}`);
      }
      if (!browserManager || typeof browserManager.acquire !== 'function') {
        throw new JobError('HLS 合并需要 Helper 浏览器，但浏览器管理器不可用。');
      }

      const absFolder = resolveInsideRoot(config.downloadRoot, folder);
      try {
        await fs.promises.mkdir(absFolder, { recursive: true });
      } catch (err) {
        throw new JobError(`无法创建媒体目录（${folder}）：${friendlyFsError(err)}。请检查 downloadRoot 是否存在且可写。`);
      }
      const deadline = startedAt + HLS_JOB_BUDGET_MS;
      const results = [];
      let context = null;
      let browserAbort = null;
      let browserLogged = false;
      logger.info(`HLS 合并使用 ffmpeg：${ffmpeg.path}（来源：${describeFfmpegSource(ffmpeg.source)}）；播放列表/分片通过 Helper 浏览器下载`);

      async function ensureContext() {
        if (context) return context;
        context = await browserManager.acquire();
        browserLease = true;
        if (!browserLogged) {
          logger.info('HLS 下载使用 Helper 浏览器网络（DoH / 正常 UA / profile cookies）；ffmpeg 只处理本地文件');
          browserLogged = true;
        }
        return context;
      }

      for (let i = 0; i < items.length; i += 1) {
        const rawItem = items[i];
        const index = normalizeIndex(rawItem, i);
        const type = normalizeType(rawItem);
        if (!isPlainObject(rawItem)) {
          const message = 'HLS 项格式无效（应为对象）。';
          results.push({ ok: false, index, type, error: message, errors: [message] });
          continue;
        }
        const item = normalizeItem(rawItem, i);
        const { candidates, errors: candidateErrors } = buildCandidates(item);
        if (!candidates.length) {
          const message = candidateErrors[candidateErrors.length - 1] || '没有可用的 HLS 播放列表地址';
          results.push({ ok: false, index, type, error: message, errors: candidateErrors });
          logger.warn(`HLS 失败：index=${index}，${firstLine(message, 240)}`);
          continue;
        }
        if (browserAbort) {
          results.push({ ok: false, index, type, error: browserAbort, errors: [browserAbort] });
          continue;
        }
        try {
          await ensureContext();
        } catch (err) {
          throw new JobError(`无法启动 Helper 浏览器执行 HLS 合并：${firstLine(errorMessage(err), 200)}`);
        }

        let success = null;
        const errors = [...candidateErrors];
        for (const candidate of candidates) {
          if (browserAbort) break;
          const remaining = deadline - Date.now();
          if (remaining <= 2000) {
            errors.push(`HLS 作业达到总时长上限（${Math.round(HLS_JOB_BUDGET_MS / 1000)} 秒）`);
            break;
          }
          logger.info(`HLS 开始：index=${index}，候选=${firstLine(candidate.url, 180)}，剩余预算约 ${Math.round(remaining / 1000)} 秒`);
          let page = null;
          let heartbeat = null;
          try {
            page = await createHlsPage(context, logger);
            const fetcher = createBrowserHlsFetcher(page);
            heartbeat = setInterval(() => {
              logger.info(`HLS 下载/合并中：index=${index}，已用时 ${Math.round((Date.now() - startedAt) / 1000)} 秒…`);
            }, HEARTBEAT_MS);
            const outcome = await runHlsPipeline({
              item,
              candidateUrl: candidate.url,
              fetcher,
              absFolder,
              ffmpegPath: ffmpeg.path,
              logger,
              deadline,
            });
            if (outcome.ok) {
              success = outcome;
              break;
            }
            errors.push(outcome.error || 'HLS 下载/合并失败');
            logger.warn(`HLS 候选失败：index=${index}，${firstLine(outcome.error || '未知错误', 240)}`);
          } catch (err) {
            if (looksLikeBrowserGone(err)) {
              browserAbort = 'Helper 浏览器在 HLS 下载/合并时关闭或崩溃，后续 HLS 未保存';
              await browserManager.invalidate(errorMessage(err)).catch(() => {});
              context = null;
              errors.push('Helper 浏览器在 HLS 下载/合并时关闭或崩溃');
              logger.warn(`Helper 浏览器在 HLS 作业中关闭/崩溃（index=${index}）；后续 HLS 本次未保存`);
              break;
            }
            const message = `HLS 候选失败：${firstLine(errorMessage(err), 320)}`;
            errors.push(message);
            logger.warn(`HLS 候选失败：index=${index}，${firstLine(errorMessage(err), 240)}`);
          } finally {
            if (heartbeat) clearInterval(heartbeat);
            if (page) {
              try { await page.close(); } catch {                                        }
            }
          }
        }

        if (success) {
          results.push(success);
          logger.info(
            `HLS 已保存：${folder}/${success.file}（index=${index}，类型=${type}，来源=hls，`
            + `${success.bytes} 字节，视频分片=${success.videoSegments}，音频分片=${success.audioSegments}）`,
          );
        } else {
          const error = errors[errors.length - 1] || 'HLS 下载/合并失败';
          results.push({ ok: false, index, type, error, errors });
          logger.warn(`HLS 失败：index=${index}，${firstLine(error, 240)}${errors.length > 1 ? `（共 ${errors.length} 条错误）` : ''}`);
        }
      }

      const saved = results.filter((entry) => entry.ok).length;
      const failed = results.length - saved;
      logger.info(`HLS 作业完成：folder=${folder}，成功 ${saved} 个，失败 ${failed} 个，用时 ${Date.now() - startedAt}ms`);
      return { ok: true, folder, hls: results, saved, failed };
    } catch (err) {
      const message = err instanceof JobError || err instanceof PathValidationError
        ? err.message
        : `HLS 作业内部错误：${errorMessage(err)}`;
      const stack = !(err instanceof JobError) && err && err.stack ? `\n${err.stack}` : '';
      logger.error(`HLS 作业失败：${message}${stack}`);
      return { ok: false, error: message };
    } finally {
      if (browserLease) {
        try { browserManager.release(); } catch {              }
      }
    }
  };
}

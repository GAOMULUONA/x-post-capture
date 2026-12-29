   
                                                              
  
                                                                          
                                                                          
                                                                              
                                                                               
                                                
  
                                                                            
                                                                                
                                                                             
                                                                        
   
import { firstLine } from './util.mjs';

export const HLS_ALLOWED_HOSTS = Object.freeze(['video.twimg.com', 'video-s.twimg.com']);
const ALLOWED_HOST_SET = new Set(HLS_ALLOWED_HOSTS);
const MAX_SEGMENTS = 5000;
const MAX_RESOURCES = 7000;
const MAX_VARIANTS = 64;
const MAX_RENDITIONS = 64;

export class HlsPlaylistError extends Error {
  constructor(message) {
    super(message);
    this.name = 'HlsPlaylistError';
  }
}

function fail(message) {
  throw new HlsPlaylistError(message);
}

                                                                                         
export function resolveAllowedHlsUrl(uri, baseUrl) {
  if (typeof uri !== 'string' || !uri.trim()) fail('HLS 资源地址为空。');
  let parsed;
  try {
    parsed = baseUrl ? new URL(uri.trim(), baseUrl) : new URL(uri.trim());
  } catch {
    fail(`HLS 资源地址无效：${firstLine(uri, 160)}`);
  }
  if (parsed.protocol !== 'https:') {
    fail(`HLS 资源必须使用 https：${firstLine(uri, 160)}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_HOST_SET.has(host)) {
    fail(`HLS 资源地址不在允许的视频 CDN（${HLS_ALLOWED_HOSTS.join(' / ')}）：${firstLine(uri, 160)}`);
  }
  if (parsed.port && parsed.port !== '443') {
    fail(`HLS 资源地址不能指定非 443 端口：${firstLine(uri, 160)}`);
  }
  if (parsed.username || parsed.password) {
    fail('HLS 资源地址不能包含用户名或密码。');
  }
  parsed.hash = '';
  return parsed.href;
}

                                                                            
export function resolveAllowedHlsPlaylistUrl(uri, baseUrl) {
  const resolved = resolveAllowedHlsUrl(uri, baseUrl);
  let url;
  try {
    url = new URL(resolved);
  } catch {
    fail(`HLS 播放列表地址无效：${firstLine(uri, 160)}`);
  }
  if (!/\.m3u8$/i.test(url.pathname)) {
    fail(`HLS 播放列表地址必须以 .m3u8 结尾：${firstLine(uri, 160)}`);
  }
  return resolved;
}

                                                                            
export function validateHlsPlaylistUrl(raw) {
  return resolveAllowedHlsPlaylistUrl(raw);
}

   
                                                                       
                                                                        
   
export function parseAttributeEntries(text) {
  const input = String(text == null ? '' : text);
  const entries = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    while (i < n && (input[i] === ',' || /\s/.test(input[i]))) i += 1;
    if (i >= n) break;
    const keyStart = i;
    while (i < n && input[i] !== '=' && input[i] !== ',') i += 1;
    if (i >= n || input[i] !== '=') {
      fail(`HLS 属性格式无效（缺少 =）：${firstLine(input, 160)}`);
    }
    const key = input.slice(keyStart, i).trim().toUpperCase();
    if (!key) fail('HLS 属性名为空。');
    i += 1;
    while (i < n && /\s/.test(input[i])) i += 1;
    let valueStart;
    let valueEnd;
    let value;
    let quoted = false;
    if (input[i] === '"') {
      quoted = true;
      i += 1;
      valueStart = i;
      let decoded = '';
      let closed = false;
      while (i < n) {
        const ch = input[i];
        if (ch === '\\' && i + 1 < n) {
          decoded += input[i + 1];
          i += 2;
          continue;
        }
        if (ch === '"') {
          valueEnd = i;
          closed = true;
          i += 1;
          break;
        }
        decoded += ch;
        i += 1;
      }
      if (!closed) fail(`HLS 属性引号未闭合：${firstLine(input, 160)}`);
      value = decoded;
      while (i < n && input[i] !== ',') i += 1;
    } else {
      while (i < n && /\s/.test(input[i])) i += 1;
      valueStart = i;
      while (i < n && input[i] !== ',') i += 1;
      const raw = input.slice(valueStart, i);
      const trimmed = raw.replace(/\s+$/, '');
      value = trimmed;
      valueEnd = valueStart + trimmed.length;
    }
    entries.push({ key, value, valueStart, valueEnd, quoted });
    if (i < n && input[i] === ',') i += 1;
  }
  return entries;
}

export function parseAttributeList(text) {
  const attrs = {};
  for (const entry of parseAttributeEntries(text)) {
    attrs[entry.key] = entry.value;
  }
  return attrs;
}

                                                                                       
function replaceUriAttribute(line, replacement) {
  const colon = line.indexOf(':');
  if (colon < 0) fail('HLS 标签缺少属性：' + firstLine(line, 120));
  const attrText = line.slice(colon + 1);
  const uriEntry = parseAttributeEntries(attrText).find((entry) => entry.key === 'URI');
  if (!uriEntry) fail(`HLS 标签缺少 URI 属性：${firstLine(line, 120)}`);
  return line.slice(0, colon + 1) + attrText.slice(0, uriEntry.valueStart) + replacement + attrText.slice(uriEntry.valueEnd);
}

function headerLines(text) {
  const source = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  const lines = source.split(/\r?\n/);
  const first = lines.find((line) => line.trim() !== '');
  if (!first || first.trim() !== '#EXTM3U') {
    fail('不是有效的 HLS 播放列表（缺少 #EXTM3U 开头）。');
  }
  return lines;
}

function splitTag(line) {
  const colon = line.indexOf(':');
  const name = (colon >= 0 ? line.slice(0, colon) : line).trim().toUpperCase();
  return { name, attrText: colon >= 0 ? line.slice(colon + 1) : '' };
}

                                                                                         
export function isMasterPlaylist(text) {
  const source = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF:') || line === '#EXT-X-STREAM-INF') return true;
  }
  return false;
}

function positiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseResolution(value) {
  const match = /^(\d{2,5})x(\d{2,5})$/i.exec(String(value == null ? '' : value).trim());
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!(width > 0 && height > 0)) return null;
  return { width, height };
}

function estimateAudioBitrate(attrs, rawUri) {
  let best = 0;
  const candidates = [attrs['GROUP-ID'], attrs.NAME];
  try {
    candidates.push(new URL(rawUri).pathname);
  } catch {
                
  }
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const match = /(?:^|[^0-9])(\d{4,7})(?:[^0-9]|$)/.exec(candidate);
    if (match) best = Math.max(best, Number(match[1]));
  }
  return best;
}

function compareVideoVariants(a, b) {
  const aPixels = (a.width || 0) * (a.height || 0);
  const bPixels = (b.width || 0) * (b.height || 0);
  if (aPixels !== bPixels) return bPixels - aPixels;
  if (a.bandwidth !== b.bandwidth) return b.bandwidth - a.bandwidth;
  if (a.averageBandwidth !== b.averageBandwidth) return b.averageBandwidth - a.averageBandwidth;
  return a.order - b.order;
}

function compareAudioRenditions(a, b) {
  if (a.bitrate !== b.bitrate) return b.bitrate - a.bitrate;
  if (a.default !== b.default) return (b.default ? 1 : 0) - (a.default ? 1 : 0);
  if (a.autoselect !== b.autoselect) return (b.autoselect ? 1 : 0) - (a.autoselect ? 1 : 0);
  return a.order - b.order;
}

   
                                                                               
                                                                               
                                                                              
   
export function parseMasterPlaylist(text, baseUrl) {
  const lines = headerLines(text);
  if (!isMasterPlaylist(text)) fail('不是 HLS 主播放列表（缺少 EXT-X-STREAM-INF）。');
  const variants = [];
  const audioRenditions = [];
  const errors = [];
  let pending = null;
  let pendingAudioOrder = 0;
  let pendingVariantOrder = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      if (!/^#EXT/i.test(line)) continue;
      const tag = splitTag(line);
      if (tag.name === '#EXT-X-STREAM-INF') {
        if (pending) fail('HLS 主播放列表的 EXT-X-STREAM-INF 缺少对应 URI。');
        const attrs = parseAttributeList(tag.attrText);
        pending = { attrs, order: pendingVariantOrder };
        pendingVariantOrder += 1;
        continue;
      }
      if (tag.name === '#EXT-X-MEDIA') {
        const attrs = parseAttributeList(tag.attrText);
        const type = String(attrs.TYPE || '').trim().toUpperCase();
        if (type === 'AUDIO') {
          const rawUri = typeof attrs.URI === 'string' ? attrs.URI.trim() : '';
          let url = null;
          let uriError = null;
          if (rawUri) {
            try {
              url = resolveAllowedHlsPlaylistUrl(rawUri, baseUrl);
            } catch (err) {
              uriError = err && err.message ? err.message : String(err);
            }
          }
          audioRenditions.push({
            type: 'audio',
            groupId: attrs['GROUP-ID'] || '',
            name: attrs.NAME || '',
            language: attrs.LANGUAGE || null,
            channels: attrs.CHANNELS || null,
            uri: rawUri || null,
            url,
            uriError,
            default: attrs.DEFAULT === 'YES',
            autoselect: attrs.AUTOSELECT === 'YES',
            bitrate: estimateAudioBitrate(attrs, rawUri),
            order: pendingAudioOrder,
          });
          pendingAudioOrder += 1;
        }
                                                                            
        continue;
      }
      if (tag.name === '#EXT-X-SESSION-KEY') {
        const attrs = parseAttributeList(tag.attrText);
        const method = String(attrs.METHOD || '').trim().toUpperCase();
        const keyFormat = typeof attrs.KEYFORMAT === 'string' ? attrs.KEYFORMAT.trim().toLowerCase() : '';
        if (method && method !== 'NONE' && method !== 'AES-128') {
          fail(`不支持的 HLS 加密方式（EXT-X-SESSION-KEY）：${method}`);
        }
        if (keyFormat && keyFormat !== 'identity') {
          fail(`不支持的 HLS KEYFORMAT（EXT-X-SESSION-KEY）：${attrs.KEYFORMAT}`);
        }
      }
      continue;
    }

    if (!pending) {
      fail(`HLS 主播放列表包含无法识别的 URI 行：${firstLine(line, 160)}`);
    }
    const active = pending;
    pending = null;
    const attrs = active.attrs;
    const resolution = parseResolution(attrs.RESOLUTION);
    let url = null;
    let uriError = null;
    try {
      url = resolveAllowedHlsPlaylistUrl(line, baseUrl);
    } catch (err) {
      uriError = err && err.message ? err.message : String(err);
      errors.push(uriError);
    }
    variants.push({
      type: 'video',
      uri: line,
      url,
      uriError,
      bandwidth: positiveNumber(attrs.BANDWIDTH) || positiveNumber(attrs['AVERAGE-BANDWIDTH']),
      averageBandwidth: positiveNumber(attrs['AVERAGE-BANDWIDTH']),
      width: resolution ? resolution.width : null,
      height: resolution ? resolution.height : null,
      codecs: attrs.CODECS || null,
      audioGroup: attrs.AUDIO || null,
      subtitlesGroup: attrs.SUBTITLES || null,
      order: active.order,
    });
    if (variants.length > MAX_VARIANTS) fail(`HLS 主播放列表的视频变体过多（上限 ${MAX_VARIANTS}）。`);
  }

  if (pending) fail('HLS 主播放列表的 EXT-X-STREAM-INF 缺少对应 URI。');
  if (!variants.some((variant) => variant.url)) {
    fail(errors[0] || 'HLS 主播放列表没有可用的视频变体。');
  }
  if (audioRenditions.length > MAX_RENDITIONS) fail(`HLS 主播放列表的音频轨过多（上限 ${MAX_RENDITIONS}）。`);
  return { kind: 'master', variants, audioRenditions, errors };
}

   
                                                                               
                                                                               
                                                                               
                                                                               
                   
   
export function selectMasterTracks(master) {
  if (!master || master.kind !== 'master') fail('不是 HLS 主播放列表。');
  const valid = (master.variants || []).filter((variant) => variant.url);
  if (!valid.length) fail('HLS 主播放列表没有可用的视频变体。');
  const video = valid.slice().sort(compareVideoVariants)[0];
  let audio = null;
  if (video.audioGroup) {
    const group = (master.audioRenditions || []).filter((rendition) => rendition.groupId === video.audioGroup);
    if (!group.length) {
      fail(`HLS 主播放列表引用了不存在的音频组：${video.audioGroup}`);
    }
    const usable = group.filter((rendition) => rendition.url);
    if (!usable.length) {
      const bad = group.find((rendition) => rendition.uriError);
      if (bad) fail(`HLS 音频播放列表地址无效：${bad.uriError}`);
                                                                              
      audio = null;
    } else {
      audio = usable.slice().sort(compareAudioRenditions)[0];
    }
  }
  return { video, audio };
}

function playlistExtension(kind, url) {
  let pathname = '';
  try {
    pathname = new URL(url).pathname;
  } catch {
    return kind === 'init' ? '.mp4' : '.bin';
  }
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(pathname);
  const ext = match ? `.${match[1].toLowerCase()}` : '';
  if (kind === 'init') {
    return ['.mp4', '.m4s', '.ts'].includes(ext) ? ext : '.mp4';
  }
  return ['.m4s', '.mp4', '.ts', '.aac', '.m4a', '.m4v', '.mp3', '.webm', '.bin'].includes(ext) ? ext : '.bin';
}

   
                               
                                                                                
                                                                                 
                                                                              
                                                   
                                                                         
                                                                             
                                                   
   
export function parseMediaPlaylist(text, baseUrl, { prefix = 'media' } = {}) {
  const safePrefix = /^[A-Za-z0-9_-]+$/.test(String(prefix)) ? String(prefix) : 'media';
  const lines = headerLines(text);
  if (isMasterPlaylist(text)) fail('期望 HLS 媒体播放列表，但拿到的是主播放列表。');
  const resources = [];
  const byKey = new Map();
  const localLines = [];
  const counters = { segment: 0, init: 0, key: 0 };
  let segmentCount = 0;
  let durationSeconds = 0;
  let hasEndList = false;

  const addResource = (kind, rawUri) => {
    const url = resolveAllowedHlsUrl(rawUri, baseUrl);
    const key = `${kind}\u0000${url}`;
    const cached = byKey.get(key);
    if (cached) return cached;
    if (resources.length >= MAX_RESOURCES) {
      fail(`HLS 媒体播放列表的资源过多（上限 ${MAX_RESOURCES}）。`);
    }
    counters[kind] += 1;
    let localFile;
    if (kind === 'segment') {
      localFile = `${safePrefix}/seg_${String(counters.segment).padStart(5, '0')}${playlistExtension('segment', url)}`;
    } else if (kind === 'init') {
      localFile = `${safePrefix}/init_${String(counters.init).padStart(3, '0')}${playlistExtension('init', url)}`;
    } else {
      localFile = `${safePrefix}/key_${String(counters.key).padStart(3, '0')}.key`;
    }
    const resource = { kind, url, localFile };
    byKey.set(key, resource);
    resources.push(resource);
    return resource;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      localLines.push('');
      continue;
    }
    if (line.startsWith('#')) {
      if (!/^#EXT/i.test(line)) {
        localLines.push(line);
        continue;
      }
      const tag = splitTag(line);
      if (tag.name === '#EXT-X-MAP') {
        const attrs = parseAttributeList(tag.attrText);
        if (Object.prototype.hasOwnProperty.call(attrs, 'BYTERANGE')) {
          fail('暂不支持 EXT-X-MAP 的 BYTERANGE。');
        }
        if (!attrs.URI) fail('EXT-X-MAP 缺少 URI。');
        const resource = addResource('init', attrs.URI);
        localLines.push(replaceUriAttribute(line, resource.localFile));
        continue;
      }
      if (tag.name === '#EXT-X-KEY') {
        const attrs = parseAttributeList(tag.attrText);
        const method = String(attrs.METHOD || '').trim().toUpperCase();
        if (method === 'NONE') {
          localLines.push(line);
          continue;
        }
        if (method !== 'AES-128') {
          fail(`不支持的 HLS 加密方式：${method || '未指定'}（仅支持无加密与 AES-128）。`);
        }
        const keyFormat = typeof attrs.KEYFORMAT === 'string' ? attrs.KEYFORMAT.trim().toLowerCase() : '';
        if (keyFormat && keyFormat !== 'identity') {
          fail(`不支持的 HLS KEYFORMAT：${attrs.KEYFORMAT}`);
        }
        if (!attrs.URI) fail('AES-128 的 EXT-X-KEY 缺少 URI。');
        const resource = addResource('key', attrs.URI);
        localLines.push(replaceUriAttribute(line, resource.localFile));
        continue;
      }
      if (tag.name === '#EXT-X-ENDLIST') {
        hasEndList = true;
        localLines.push(line);
        continue;
      }
      if (tag.name === '#EXT-X-BYTERANGE') {
        fail('暂不支持 EXT-X-BYTERANGE 分片。');
      }
      if (tag.name === '#EXTINF') {
        const number = Number(tag.attrText.split(',')[0]);
        if (Number.isFinite(number) && number > 0) durationSeconds += number;
        localLines.push(line);
        continue;
      }
      if (tag.name === '#EXT-X-STREAM-INF') {
        fail('媒体播放列表中不应出现 EXT-X-STREAM-INF。');
      }
                                                                               
                                                                              
      if (tag.attrText) {
        let entries = [];
        try {
          entries = parseAttributeEntries(tag.attrText);
        } catch {
                                                                                
          entries = [];
        }
        if (entries.some((entry) => entry.key === 'URI')) {
          fail(`播放列表包含暂不支持的带 URI 标签：${tag.name}`);
        }
      }
      localLines.push(line);
      continue;
    }

                        
    segmentCount += 1;
    if (segmentCount > MAX_SEGMENTS) {
      fail(`HLS 媒体播放列表的分片过多（上限 ${MAX_SEGMENTS}）。`);
    }
    const resource = addResource('segment', line);
    localLines.push(resource.localFile);
  }

  if (!segmentCount) fail('HLS 媒体播放列表没有分片。');
  if (!hasEndList) fail('HLS 媒体播放列表缺少 #EXT-X-ENDLIST（可能是直播或未完成的列表），暂不支持。');
  return {
    kind: 'media',
    prefix: safePrefix,
    localPlaylist: `${localLines.join('\n')}\n`,
    resources,
    segmentCount,
    durationSeconds,
    hasEndList,
  };
}


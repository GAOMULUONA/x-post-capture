'use strict';

   
                                                   
  
                                                                               
                                                       
                                                                                     
                                                                                    
                                                                                           
                                                                                 
                                                                              
                                                       
  
                                                                               
                                                                              
                      
   

(() => {
  if (window.__xpcMetaHookLoaded) return;
  window.__xpcMetaHookLoaded = true;

  const cache = new Map();
  let lastTestSig = '';

  const first = (...values) => {
    for (const value of values) {
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return null;
  };

  function decodeEntities(text) {
    return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
      const lower = code.toLowerCase();
      if (lower === 'amp') return '&';
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'quot') return '"';
      if (lower === 'apos') return "'";
      if (lower === 'nbsp') return ' ';
      if (lower.startsWith('#x')) {
        const num = parseInt(lower.slice(2), 16);
        return Number.isFinite(num) ? String.fromCodePoint(num) : match;
      }
      if (lower.startsWith('#')) {
        const num = parseInt(lower.slice(1), 10);
        return Number.isFinite(num) ? String.fromCodePoint(num) : match;
      }
      return match;
    });
  }

                                                                                 
                                                                              
  function codePointToJsIndex(text, cpIndex) {
    let cp = 0;
    let i = 0;
    while (i < text.length && cp < cpIndex) {
      const code = text.codePointAt(i);
      i += code > 0xffff ? 2 : 1;
      cp += 1;
    }
    return i;
  }

  function cleanApiText(tweet) {
    const legacy = tweet.legacy || {};
    const details = tweet.details || {};
    let text = first(
      tweet.note_tweet?.note_tweet_results?.result?.text,
      details.full_text,
      legacy.full_text,
      tweet.text,
      '',
    );
    if (!text) return '';

                                                                                         
    const ranges = [];
    const media = [
      ...(Array.isArray(legacy.extended_entities?.media) ? legacy.extended_entities.media : []),
      ...(Array.isArray(legacy.entities?.media) ? legacy.entities.media : []),
      ...(Array.isArray(details.media) ? details.media : []),
      ...(Array.isArray(tweet.media_entities2) ? tweet.media_entities2 : []),
    ];
    for (const item of media) {
      if (Array.isArray(item?.indices) && item.indices.length === 2) {
        const start = Number(item.indices[0]);
        const end = Number(item.indices[1]);
        if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= text.length) {
          ranges.push([start, end]);
        }
      }
    }
    ranges.sort((a, b) => b[0] - a[0]);
    for (const [startCp, endCp] of ranges) {
      let start = codePointToJsIndex(text, startCp);
      const end = codePointToJsIndex(text, endCp);
      if (start > 0 && /\s/.test(text[start - 1])) start -= 1;
      text = text.slice(0, start) + text.slice(end);
    }

                                                                 
    const urlEntities = [
      ...(Array.isArray(legacy.entities?.urls) ? legacy.entities.urls : []),
      ...(Array.isArray(details.url_entities) ? details.url_entities : []),
      ...(Array.isArray(tweet.url_entities) ? tweet.url_entities : []),
      ...(Array.isArray(details.entities?.urls) ? details.entities.urls : []),
    ];
    const seenUrls = new Set();
    for (const entity of urlEntities) {
      if (!entity || typeof entity !== 'object') continue;
      const shortUrl = entity.url || entity.url_short;
      if (!shortUrl || seenUrls.has(shortUrl) || !text.includes(shortUrl)) continue;
      seenUrls.add(shortUrl);
      let display = entity.display_url || entity.expanded_url || entity.url;
      if (!display) continue;
      if (entity.display_url) display = entity.display_url;
      else display = String(display).replace(/^https?:\/\//i, '');
      text = text.split(shortUrl).join(display);
    }

    return decodeEntities(text).replace(/\r\n?/g, '\n').trim();
  }

  function extractUser(tweet) {
    const user = tweet.core?.user_results?.result || tweet.user_results?.result || {};
    const legacy = user.legacy || {};
    const core = user.core || {};
    const authorId = first(user.rest_id, legacy.id_str);
    const handle = first(core.screen_name, legacy.screen_name, user.screen_name);
    const name = first(core.name, legacy.name, user.name);
    return {
      authorId: authorId ? String(authorId) : null,
      handle: handle ? String(handle) : null,
      name: name ? String(name) : null,
    };
  }

  function extractTranslation(tweet) {
    let text = null;
    let destination = null;
    let source = null;
    let available = false;

    const modern = tweet.grok_translated_post;
    if (modern && typeof modern === 'object') {
      if (modern.data && typeof modern.data === 'object') {
        text = first(text, modern.data.translation, modern.data.translated_text);
        destination = first(destination, modern.data.destination_language, modern.data.target_language);
        source = first(source, modern.data.source_language);
        available = available || modern.is_available === true || !!text;
      }
      text = first(text, modern.translation, modern.translated_text);
      destination = first(destination, modern.destination_language, modern.target_language);
      source = first(source, modern.source_language);
      available = available || !!text || modern.is_available === true;
    }

    const older = tweet.grok_translated_post_with_availability;
    if (older && typeof older === 'object') {
      available = available || older.is_available === true;
      const data = older.data && typeof older.data === 'object' ? older.data : (older.is_available ? older : null);
      if (data) {
        text = first(text, data.translation, data.translated_text);
        destination = first(destination, data.destination_language, data.target_language);
        source = first(source, data.source_language);
        available = available || !!text;
      }
    }

    return {
      text: typeof text === 'string' && text.trim() ? text.trim() : null,
      destinationLanguage: destination ? String(destination) : null,
      sourceLanguage: source ? String(source) : null,
      available,
    };
  }

  const VIDEO_HOSTS = new Set(['video.twimg.com', 'video-s.twimg.com']);
  const MAX_HLS_VARIANTS = 8;

     
                                                                               
                                                                                 
                                                                               
                                               
     
  function normalizeVideoUrl(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      const url = new URL(raw.trim());
      if (url.protocol !== 'https:' || !VIDEO_HOSTS.has(url.hostname.toLowerCase())) return null;
      if (url.port && url.port !== '443') return null;
      if (url.username || url.password) return null;
      if (!/\.mp4$/i.test(url.pathname)) return null;
      return url.href;
    } catch {
      return null;
    }
  }

  function normalizeHlsUrl(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      const url = new URL(raw.trim());
      if (url.protocol !== 'https:' || !VIDEO_HOSTS.has(url.hostname.toLowerCase())) return null;
      if (url.port && url.port !== '443') return null;
      if (url.username || url.password) return null;
      if (!/\.m3u8$/i.test(url.pathname)) return null;
      url.hash = '';
      return url.href;
    } catch {
      return null;
    }
  }

  function videoResolutionScore(url) {
    try {
      const match = new URL(url).pathname.match(/\/(\d{2,5})x(\d{2,5})\//);
      return match ? Number(match[1]) * Number(match[2]) : 0;
    } catch {
      return 0;
    }
  }

  function sortVideoVariants(variants) {
    return variants.slice().sort((a, b) => (
      (b.bitrate - a.bitrate)
      || (videoResolutionScore(b.url) - videoResolutionScore(a.url))
      || a.url.localeCompare(b.url)
    ));
  }

  function sortHlsVariants(variants) {
    return variants.slice().sort((a, b) => (
      (b.bitrate - a.bitrate)
      || a.url.localeCompare(b.url)
    ));
  }

     
                                                                            
                                                                           
                                                                                 
                                                                                
     
  function extractMedia(tweet) {
    const legacy = tweet.legacy || {};
    const details = tweet.details || {};
    const lists = [
      legacy.extended_entities && legacy.extended_entities.media,
      legacy.entities && legacy.entities.media,
      details.extended_entities && details.extended_entities.media,
      details.media,
      tweet.media_entities2,
      tweet.media_entities,
    ];
    const byId = new Map();

    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const type = raw.type === 'animated_gif' ? 'gif' : raw.type === 'video' ? 'video' : null;
        if (!type) continue;

        const info = raw.video_info && typeof raw.video_info === 'object' ? raw.video_info : {};
        const original = raw.original_info && typeof raw.original_info === 'object' ? raw.original_info : {};
        const sizes = raw.sizes && typeof raw.sizes === 'object' ? raw.sizes : {};
        const large = sizes.large && typeof sizes.large === 'object' ? sizes.large : {};
        const firstVariant = Array.isArray(info.variants) && info.variants[0] && typeof info.variants[0] === 'object'
          ? info.variants[0]
          : {};
        const id = first(
          raw.id_str,
          raw.media_key,
          raw.id,
          raw.media_url_https,
          firstVariant.url,
        );
        if (!id) continue;
        const key = String(id);

        let entry = byId.get(key);
        if (!entry) {
          entry = {
            mediaId: key,
            type,
            width: null,
            height: null,
            durationMs: null,
            altText: null,
            posterUrl: null,
            hasHls: false,
            variants: [],
            hlsVariants: [],
          };
          byId.set(key, entry);
        }

        if (entry.width === null) {
          const width = Number(first(original.width, large.w, raw.width));
          if (Number.isFinite(width) && width > 0) entry.width = Math.round(width);
        }
        if (entry.height === null) {
          const height = Number(first(original.height, large.h, raw.height));
          if (Number.isFinite(height) && height > 0) entry.height = Math.round(height);
        }
        if (entry.durationMs === null) {
          const duration = Number(first(info.duration_millis, raw.duration_millis));
          if (Number.isFinite(duration) && duration > 0) entry.durationMs = Math.round(duration);
        }
        if (!entry.altText) {
          const alt = first(raw.ext_alt_text, raw.alt_text);
          if (typeof alt === 'string' && alt.trim()) entry.altText = alt.trim().slice(0, 300);
        }
        if (!entry.posterUrl) {
          const poster = first(raw.media_url_https, raw.media_url);
          if (typeof poster === 'string' && /^https:\/\/pbs\.twimg\.com\//i.test(poster)) entry.posterUrl = poster;
        }

        const variants = Array.isArray(info.variants) ? info.variants : [];
        for (const variant of variants) {
          if (!variant || typeof variant !== 'object') continue;
          const rawUrl = typeof variant.url === 'string' ? variant.url.trim() : '';
          if (!rawUrl) continue;
          const contentType = String(variant.content_type || '').split(';')[0].trim().toLowerCase();
          if (/mpegurl/i.test(contentType) || /\.m3u8(?:$|\?)/i.test(rawUrl)) {
            entry.hasHls = true;
            const hlsUrl = normalizeHlsUrl(rawUrl);
            if (hlsUrl && !entry.hlsVariants.some((existing) => existing.url === hlsUrl)) {
              const bitrate = Number(variant.bitrate);
              entry.hlsVariants.push({
                url: hlsUrl,
                bitrate: Number.isFinite(bitrate) && bitrate > 0 ? Math.round(bitrate) : 0,
              });
            }
            continue;
          }
          const isMp4 = contentType === 'video/mp4' || (!contentType && /\.mp4(?:$|\?)/i.test(rawUrl));
          if (!isMp4) continue;
          const url = normalizeVideoUrl(rawUrl);
          if (!url) continue;
          if (entry.variants.some((existing) => existing.url === url)) continue;
          const bitrate = Number(variant.bitrate);
          entry.variants.push({
            url,
            bitrate: Number.isFinite(bitrate) && bitrate > 0 ? Math.round(bitrate) : 0,
          });
        }
      }
    }

                                                                              
                                                                              
    return [...byId.values()]
      .filter((entry) => entry.variants.length > 0 || entry.hasHls)
      .slice(0, 20)
      .map((entry) => ({
        ...entry,
        variants: sortVideoVariants(entry.variants).slice(0, 12),
        hlsVariants: sortHlsVariants(entry.hlsVariants).slice(0, MAX_HLS_VARIANTS),
      }));
  }

  function extractRecord(tweet, depth = 0) {
    const legacy = tweet.legacy || {};
    const details = tweet.details || {};
    const id = first(legacy.id_str, tweet.rest_id);
    if (!id || !/^\d{5,25}$/.test(String(id))) return null;
    const user = extractUser(tweet);
    const translation = extractTranslation(tweet);
    const media = extractMedia(tweet);

    let createdAt = null;
    let createdAtMs = first(details.created_at_ms, legacy.created_at_ms);
    if (createdAtMs !== null) {
      const date = new Date(Number(createdAtMs));
      if (!Number.isNaN(date.getTime())) createdAt = date.toISOString();
    }
    if (!createdAt && legacy.created_at) {
      const date = new Date(legacy.created_at);
      if (!Number.isNaN(date.getTime())) createdAt = date.toISOString();
    }

    return {
      id: String(id),
      authorId: user.authorId,
      handle: user.handle,
      name: user.name,
      originalText: cleanApiText(tweet),
      originalLanguage: first(legacy.lang, tweet.lang, details.lang),
      createdAt,
      translatedText: translation.text,
      translatedLanguage: translation.destinationLanguage,
      translationAvailable: translation.available || !!translation.text,
      translationSourceLanguage: translation.sourceLanguage,
      ...(media.length ? { media } : {}),
    };
  }

  function mergeRecord(previous, next) {
    const merged = { ...(previous || {}) };
    for (const key of Object.keys(next || {})) {
      const value = next[key];
      if (value !== null && value !== undefined && value !== '') merged[key] = value;
      else if (!(key in merged)) merged[key] = value;
    }
    return merged;
  }

  function extractFromJson(json) {
    const found = new Map();
    let visited = 0;
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 24 || visited > 60000) return;
      visited += 1;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, depth + 1);
        return;
      }
      if ((node.__typename === 'Tweet' || node.__isTweetResult === 'Tweet') && (node.rest_id || node.legacy?.id_str)) {
        try {
          const record = extractRecord(node, depth);
          if (record) found.set(record.id, mergeRecord(found.get(record.id), record));
        } catch {                                             }
      }
      for (const key of Object.keys(node)) {
        const value = node[key];
        if (value && typeof value === 'object') walk(value, depth + 1);
      }
    };
    walk(json, 0);
    return found;
  }

  function remember(records) {
    const changed = [];
    for (const record of records.values()) {
      if (!record || !record.id) continue;
      const next = mergeRecord(cache.get(record.id), record);
      cache.set(next.id, next);
      changed.push(next);
    }
    return changed;
  }

  function publish(records) {
    if (!records || !records.length) return;
    try {
      window.postMessage({ source: 'xpc-meta', type: 'XPC_TWEET_META', tweets: records }, '*');
      document.documentElement.dataset.xpcMetaCount = String(snapshot().length);
    } catch {              }
  }

  function markMetaCount() {
    try { document.documentElement.dataset.xpcMetaCount = String(snapshot().length); } catch {              }
  }

  function handleJson(json) {
    const records = extractFromJson(json);
    if (!records.size) return;
    publish(remember(records));
  }

  function testRecords() {
    try {
      const list = Array.isArray(window.__XPC_TEST_META__) ? window.__XPC_TEST_META__ : [];
      return list.filter((record) => record && record.id).map((record) => ({ ...record }));
    } catch {
      return [];
    }
  }

  function snapshot() {
    const merged = new Map(cache);
    for (const record of testRecords()) merged.set(String(record.id), mergeRecord(merged.get(String(record.id)), record));
    return [...merged.values()];
  }

  function safeUrl(input) {
    try {
      if (typeof input === 'string') return input;
      if (input && typeof input.url === 'string') return input.url;
      if (input && typeof input.href === 'string') return input.href;
      return String(input || '');
    } catch {
      return '';
    }
  }

  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function xpcFetch(...args) {
      const promise = originalFetch.apply(this, args);
      try {
        const url = safeUrl(args[0]);
        if (/\/graphql\//i.test(url)) {
          promise.then((response) => {
            try {
              if (response && response.ok && typeof response.clone === 'function') {
                response.clone().json().then((json) => {
                  try { handleJson(json); } catch {              }
                }).catch(() => {});
              }
            } catch {              }
          }, () => {});
        }
      } catch {                                     }
      return promise;
    };
  }

  const XHR = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (XHR && typeof XHR.open === 'function' && typeof XHR.send === 'function') {
    const originalOpen = XHR.open;
    const originalSend = XHR.send;
    XHR.open = function xpcOpen(method, url, ...rest) {
      try { this.__xpcGraphqlUrl = safeUrl(url); } catch {              }
      return originalOpen.call(this, method, url, ...rest);
    };
    XHR.send = function xpcSend(...args) {
      try {
        this.addEventListener('load', () => {
          try {
            if (/\/graphql\//i.test(this.__xpcGraphqlUrl || '') && this.status === 200) {
              handleJson(JSON.parse(this.responseText));
            }
          } catch {              }
        });
      } catch {              }
      return originalSend.apply(this, args);
    };
  }

  window.addEventListener('message', (event) => {
    try {
      if (event.source !== window || !event.data || event.data.source !== 'xpc-content') return;
      if (event.data.type === 'XPC_GET_META') {
        window.postMessage({ source: 'xpc-meta', type: 'XPC_META_SNAPSHOT', tweets: snapshot() }, '*');
        markMetaCount();
      }
    } catch {              }
  });

                                                                                   
                                                                                     
  window.addEventListener('message', (event) => {
    try {
      if (event.source !== window || !event.data || event.data.source !== 'xpc-test') return;
      if (event.data.type === 'XPC_TEST_META_READY') {
        const records = testRecords();
        const signature = JSON.stringify(records);
        if (signature !== lastTestSig) {
          lastTestSig = signature;
          const merged = records.map((record) => mergeRecord(cache.get(String(record.id)), record));
          publish(merged);
          markMetaCount();
        }
      }
    } catch {              }
  });
})();

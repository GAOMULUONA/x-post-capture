'use strict';

   
                            
  
                                                                    
                                                              
                                                           
                             
                                                                                
                                                                                
                                                                               
                                                                             
                                                                        
  
                                                                            
                                                                               
                                                                      
   

(() => {
  if (window.__xpcContentLoaded) return;
  window.__xpcContentLoaded = true;

  const VERSION = '1.0.0';
  const DEFAULTS = Object.freeze({
    folder: 'X-Post-Captures',
    scale: 2,
    original: true,
    meta: true,
    saveMedia: false,
    hlsMerge: false,
    gifConvert: false,
    outputMode: 'files',
    helperEnabled: true,
    helperUrl: 'http://127.0.0.1:18777',
    helperToken: '',
  });
  const MAX_DIMENSION = 16000;
  const MIN_SCALE = 0.25;
  const VIDEO_HOSTS = new Set(['video.twimg.com', 'video-s.twimg.com']);
  const MAX_MEDIA_ITEMS = 20;
  const MAX_MEDIA_VARIANTS = 12;
  const MAX_HLS_VARIANTS = 8;

                                                                              
                                                                                   
  const MEDIA_URL_RE = /^https?:\/\/pbs\.twimg\.com\/media\/([A-Za-z0-9_-]+)/;

                                                                          
                                                                           
                                                                          

  let rawSettings = { ...DEFAULTS };
  let settings = { ...DEFAULTS };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });

  function normalizeSettings(raw) {
    const merged = { ...DEFAULTS, ...(raw || {}) };
    const folder = String(merged.folder == null ? '' : merged.folder).trim();
    const saveMedia = merged.saveMedia === true;
    const outputMode = ['files', 'files+zip', 'zip-only'].includes(merged.outputMode) ? merged.outputMode : 'files';
    return {
      folder: folder || DEFAULTS.folder,
      scale: Number(merged.scale) === 1 ? 1 : 2,
      original: merged.original !== false,
      meta: merged.meta !== false,
      saveMedia,
                                                                          
      hlsMerge: saveMedia && merged.hlsMerge === true,
                                                                               
      gifConvert: saveMedia && merged.gifConvert === true,
      outputMode,
      helperEnabled: merged.helperEnabled !== false,
      helperUrl: String(merged.helperUrl == null ? '' : merged.helperUrl).trim() || 'http://127.0.0.1:18777',
      helperToken: String(merged.helperToken == null ? '' : merged.helperToken),
    };
  }

  try {
    chrome.storage.sync.get(DEFAULTS).then((stored) => {
      rawSettings = { ...DEFAULTS, ...(stored || {}) };
      settings = normalizeSettings(rawSettings);
      resolveReady();
    }).catch(() => resolveReady());
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      let touched = false;
      for (const key of Object.keys(DEFAULTS)) {
        if (key in changes) {
          rawSettings[key] = changes[key].newValue;
          touched = true;
        }
      }
      if (touched) settings = normalizeSettings(rawSettings);
    });
  } catch {
    resolveReady();
  }

                                                                          
                                                                           
                                                                          

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const nextFrames = (count = 2) => new Promise((resolve) => {
    let left = Math.max(1, count);
    const tick = () => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  function oneLine(value) {
    return String(value == null ? '' : value).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function cleanMultiline(value) {
    return String(value == null ? '' : value)
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function isOwn(el, article) {
    return !!el && el.closest('article') === article;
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

  function sanitizeBaseFolder(value) {
    return String(value || DEFAULTS.folder)
      .replace(/\\/g, '/')
      .split('/')
      .map(sanitizeSegment)
      .filter(Boolean)
      .slice(0, 6)
      .join('/') || DEFAULTS.folder;
  }

                                                                               
                                                                                 
                                                                               
                                                                          
  function getFolderInfo(scraped) {
    const base = sanitizeBaseFolder(settings.folder);
    const authorId = scraped.authorId && /^\d{5,25}$/.test(String(scraped.authorId)) ? String(scraped.authorId) : null;
    const postId = sanitizeSegment(scraped.id || String(Date.now()));
    if (authorId) {
      const authorDir = `${base}/${authorId}`;
      return { base, folder: `${authorDir}/${postId}`, authorDir, authorId, legacy: false };
    }
    const handle = sanitizeSegment(scraped.handle || 'unknown');
    const legacyDir = `${base}/${sanitizeSegment(`${handle}_${postId}`)}`;
    return { base, folder: legacyDir, authorDir: legacyDir, authorId: null, legacy: true };
  }

  async function sendBackground(message, timeoutMs = 60000, timeoutMessage = '操作超时，请稍后重试。') {
    let response;
    let timer;
    try {
      response = await Promise.race([
        chrome.runtime.sendMessage(message),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
        }),
      ]);
    } catch (err) {
      const text = String((err && err.message) || err || '');
      if (/Extension context invalidated/i.test(text)) {
        throw new Error('扩展已更新或重新加载，请刷新本页后重试。');
      }
      if (/Receiving end does not exist|Could not establish connection/i.test(text)) {
        throw new Error('扩展后台暂时没有响应，请刷新页面后重试。');
      }
      throw new Error(text || '扩展后台没有响应');
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!response || typeof response !== 'object') {
      throw new Error('扩展后台没有返回结果，请刷新页面后重试。');
    }
    return response;
  }

                                                                          
                                                                           
                                                                          

  const tweetMeta = new Map();

  function mergeTweetMeta(record) {
    if (!record || !record.id) return;
    const id = String(record.id);
    const previous = tweetMeta.get(id) || {};
    const merged = { ...previous };
    for (const key of Object.keys(record)) {
      const value = record[key];
      if (value !== null && value !== undefined && value !== '') merged[key] = value;
      else if (!(key in merged)) merged[key] = value;
    }
    tweetMeta.set(id, merged);
  }

  function getTweetMeta(id) {
    return id ? tweetMeta.get(String(id)) || null : null;
  }

  window.addEventListener('message', (event) => {
    try {
      if (event.source !== window || !event.data || event.data.source !== 'xpc-meta') return;
      if (event.data.type !== 'XPC_TWEET_META' && event.data.type !== 'XPC_META_SNAPSHOT') return;
      for (const record of event.data.tweets || []) mergeTweetMeta(record);
    } catch {                                 }
  });

  try {
    window.postMessage({ source: 'xpc-content', type: 'XPC_GET_META' }, '*');
  } catch {              }

                                                                          
                                                                           
                                                                          

  const SVG_OPEN = '<svg class="xpc-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">';
  const ICONS = {
    screenshot: `${SVG_OPEN}<path d="M3.6 8.3h2.9L8 5.7h8l1.5 2.6h2.9a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H3.6a1 1 0 0 1-1-1V9.3a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.7" r="3.6"/></svg>`,
    images: `${SVG_OPEN}<rect x="3" y="3.7" width="18" height="16.6" rx="2.2"/><circle cx="8.3" cy="8.9" r="1.5"/><path d="m4.2 17.2 4.6-4.6 3.2 3.2 2.7-2.7 5.1 5.1"/></svg>`,
    all: `${SVG_OPEN}<path d="M4 4.2h16v4.1H4z"/><path d="M5.5 8.3h13V19a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V8.3Z"/><path d="M9.4 13.3h5.2"/></svg>`,
  };
  const SPINNER_HTML = '<span class="xpc-spin" aria-hidden="true"></span>';

                                                                          
                                                                           
                                                                          

  const ui = { tooltip: null, toastStack: null, tipTimer: 0, tipBtn: null };

  function ensureTooltip() {
    if (!ui.tooltip || !ui.tooltip.isConnected) {
      const tip = document.createElement('div');
      tip.className = 'xpc-tooltip';
      tip.setAttribute('role', 'tooltip');
      tip.setAttribute('data-xpc-ui', '');
      document.body.appendChild(tip);
      ui.tooltip = tip;
    }
    return ui.tooltip;
  }

  function showTooltipNow(btn) {
    if (!btn || !btn.isConnected || !document.body) return;
    if (document.documentElement.classList.contains('xpc-capturing')) return;
    const text = btn.getAttribute('data-tip') || btn.getAttribute('aria-label') || '';
    if (!text) return;
    const tip = ensureTooltip();
    tip.textContent = text;
    tip.style.left = '0px';
    tip.style.top = '0px';
    tip.classList.add('xpc-show');
    const rect = btn.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let left = rect.left + rect.width / 2 - tw / 2;
    left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
    let top = rect.top - th - 8;
    if (top < 8) top = rect.bottom + 8;
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  function scheduleTooltip(btn) {
    clearTimeout(ui.tipTimer);
    ui.tipBtn = btn;
    ui.tipTimer = setTimeout(() => {
      if (ui.tipBtn === btn) showTooltipNow(btn);
    }, 320);
  }

  function hideTooltip() {
    clearTimeout(ui.tipTimer);
    ui.tipBtn = null;
    if (ui.tooltip) ui.tooltip.classList.remove('xpc-show');
  }

  window.addEventListener('scroll', hideTooltip, true);
  window.addEventListener('resize', hideTooltip);

                                                                          
                                                                           
                                                                          

  function ensureToastStack() {
    if (!ui.toastStack || !ui.toastStack.isConnected) {
      const stack = document.createElement('div');
      stack.className = 'xpc-toast-stack';
      stack.setAttribute('data-xpc-ui', '');
      document.body.appendChild(stack);
      ui.toastStack = stack;
    }
    return ui.toastStack;
  }

  function createToast(initial) {
    const stack = ensureToastStack();
    const el = document.createElement('div');
    el.className = 'xpc-toast';
    const icon = document.createElement('span');
    icon.className = 'xpc-toast-icon';
    icon.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    body.className = 'xpc-toast-body';
    const titleEl = document.createElement('div');
    titleEl.className = 'xpc-toast-title';
    const detailEl = document.createElement('div');
    detailEl.className = 'xpc-toast-detail';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'xpc-toast-close';
    closeBtn.setAttribute('aria-label', '关闭提示');
    closeBtn.textContent = '×';
    body.append(titleEl, detailEl);
    el.append(icon, body, closeBtn);
    stack.appendChild(el);
    while (stack.children.length > 3) stack.firstElementChild.remove();

    let closeTimer = 0;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearTimeout(closeTimer);
      el.remove();
    };
    el.addEventListener('click', close);
    closeBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      close();
    });

    const api = {
      el,
      close,
      set(patch) {
        if (closed) return;
        const data = patch || {};
        const kind = data.kind || 'info';
        el.className = `xpc-toast xpc-toast-${kind}`;
        el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
        icon.className = `xpc-toast-icon xpc-toast-icon-${kind}`;
        if (kind === 'progress') icon.innerHTML = '<span class="xpc-toast-spin"></span>';
        else icon.textContent = kind === 'success' ? '✓' : kind === 'error' ? '!' : 'i';
        titleEl.textContent = data.title || '';
        detailEl.textContent = data.detail || '';
        detailEl.hidden = !data.detail;
        clearTimeout(closeTimer);
        if (data.timeout) closeTimer = setTimeout(close, data.timeout);
        else if (kind === 'success') closeTimer = setTimeout(close, 5600);
      },
    };
    api.set(initial);
    return api;
  }

                                                                          
                                                                           
                                                                          

  function parseStatusHref(href) {
    try {
      const url = new URL(href, location.origin);
      if (!/(^|\.)(x|twitter)\.com$/i.test(url.hostname)) return null;
      const parts = url.pathname.split('/').filter(Boolean);
      const statusIndex = parts.findIndex((p) => p === 'status' || p === 'statuses');
      if (statusIndex < 1) return null;
      const id = parts[statusIndex + 1] || '';
      if (!/^\d{5,25}$/.test(id)) return null;
      let handle = parts[statusIndex - 1] || '';
      if (handle.toLowerCase() === 'web' && parts[statusIndex - 2] === 'i') handle = 'i';
      if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) return null;
      return { handle, id };
    } catch {
      return null;
    }
  }

  function looksLikeTimeText(value) {
    const text = oneLine(value);
    if (text.length < 4 || text.length > 48) return false;
    if (!/\d/.test(text)) return false;
    if (/(photo|video)/i.test(text)) return false;
    return /(:|am|pm|上午|下午|年|月|[·•])/i.test(text);
  }

  function identifyTweet(article) {
    const ownLinks = [...article.querySelectorAll('a[href*="/status/"]')]
      .filter((a) => isOwn(a, article))
      .map((a) => ({ a, info: parseStatusHref(a.getAttribute('href') || '') }))
      .filter((entry) => entry.info);

    const pageInfo = parseStatusHref(location.pathname);
    const isFirst = article === document.querySelector('article');
    const onStatusPage = !!pageInfo && location.pathname.includes('/status/');

    let chosen = null;
    let source = '';

    if (isFirst && onStatusPage) {
      chosen = pageInfo;
      source = 'page-url';
    }
    if (!chosen) {
                                                                                 
                                                            
      const timeLinks = ownLinks.filter(({ a }) => a.querySelector('time') || looksLikeTimeText(a.textContent));
      if (timeLinks.length) {
        chosen = timeLinks[timeLinks.length - 1].info;
        source = 'time-link';
      }
    }
    if (!chosen && ownLinks.length) {
                                                                                   
                                                       
      const counts = new Map();
      for (const { info } of ownLinks) counts.set(info.id, (counts.get(info.id) || 0) + 1);
      let bestCount = -1;
      for (const { info } of ownLinks) {
        const count = counts.get(info.id) || 0;
        if (count >= bestCount) {
          bestCount = count;
          chosen = info;
        }
      }
      source = 'status-link';
    }
    if (!chosen && onStatusPage) {
      chosen = pageInfo;
      source = 'page-url';
    }

                                                                                 
                                                                     
    const profileHrefRe = /^\/[A-Za-z0-9_]{1,15}\/?$/;
    const header = [...article.querySelectorAll('[data-testid="User-Name"]')].find((el) => isOwn(el, article)) || null;
    let authorAnchors = [...article.querySelectorAll('a[href]')].filter((a) => {
      if (!isOwn(a, article)) return false;
      return profileHrefRe.test(a.getAttribute('href') || '') && oneLine(a.textContent).length > 0;
    });
    if (header) {
      const inner = [...header.querySelectorAll('a[href]')].filter((a) => {
        if (!isOwn(a, article)) return false;
        return profileHrefRe.test(a.getAttribute('href') || '') && oneLine(a.textContent).length > 0;
      });
      if (inner.length) authorAnchors = inner;
    }

    const atAnchor = authorAnchors.find((a) => oneLine(a.textContent).startsWith('@'));
    const nameAnchor = authorAnchors.find((a) => {
      const text = oneLine(a.textContent);
      return text && !text.startsWith('@');
    });

    let handle = chosen && !['i', 'web'].includes(String(chosen.handle).toLowerCase()) ? chosen.handle : null;
    if (!handle && atAnchor) handle = (atAnchor.getAttribute('href') || '').replace(/^\/|\/$/g, '');
    if (!handle && nameAnchor) handle = (nameAnchor.getAttribute('href') || '').replace(/^\/|\/$/g, '');
    if (!handle && chosen) handle = chosen.handle;
    if (handle && ['i', 'web'].includes(String(handle).toLowerCase())) handle = null;
    if (handle && !/^[A-Za-z0-9_]{1,15}$/.test(handle)) handle = null;

    let displayName = '';
    if (nameAnchor) {
      displayName = oneLine(nameAnchor.textContent);
    }
    if (!displayName && header) {
      const text = oneLine(header.textContent);
      const withoutHandle = text.replace(/\s*@[A-Za-z0-9_]{1,15}\s*$/, '').trim();
      displayName = withoutHandle || '';
    }
    if (displayName.startsWith('@')) displayName = '';
    if (displayName.length > 120) displayName = displayName.slice(0, 120);
    if (!displayName) displayName = handle || '';

    const id = chosen ? chosen.id : null;
    const tweetUrl = id ? `https://x.com/${handle || (chosen && chosen.handle) || 'i'}/status/${id}` : null;

                                                                             
                                                                             
                                 
    let postedAt = null;
    let postedAtText = '';
    const timeEls = [...article.querySelectorAll('time[datetime]')].filter((el) => isOwn(el, article));
    let timeEl = null;
    if (timeEls.length) {
      if (chosen && chosen.id) {
        timeEl = timeEls.find((el) => {
          const link = el.closest('a');
          const info = link ? parseStatusHref(link.getAttribute('href') || '') : null;
          return !!(info && info.id === chosen.id);
        }) || null;
      }
      if (!timeEl) timeEl = timeEls[timeEls.length - 1];
    }
    if (timeEl) {
      postedAt = timeEl.getAttribute('datetime') || null;
      const parentLink = timeEl.closest('a');
      postedAtText = oneLine(parentLink ? parentLink.textContent : timeEl.textContent);
    }
    if (!postedAtText) {
      const timeLink = [...ownLinks].reverse().find(({ a }) => a.querySelector('time') || looksLikeTimeText(a.textContent));
      if (timeLink) {
        postedAtText = oneLine(timeLink.a.textContent);
        if (!postedAt && postedAtText) {
          const parsed = new Date(postedAtText.replace(/[·•]/g, ' ').replace(/\s+/g, ' '));
          if (!Number.isNaN(parsed.getTime())) postedAt = parsed.toISOString();
        }
      }
    }
    if (!postedAt && postedAtText) {
      const parsed = new Date(postedAtText.replace(/[·•]/g, ' ').replace(/\s+/g, ' '));
      if (!Number.isNaN(parsed.getTime())) postedAt = parsed.toISOString();
    }

    return { id, handle: handle || null, displayName, tweetUrl, postedAt, postedAtText, source };
  }

  function normalizeForCompare(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function elementVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0;
  }

  function hasTranslationMarkers(article) {
    const text = article.innerText || '';
    if (/显示原文|Show original|翻译自|Translated from|由\s*Grok\s*翻译|Translated by Grok|Grok\s*翻译/i.test(text)) return true;
    for (const button of article.querySelectorAll('button, [role="button"]')) {
      const label = ((button.innerText || '') + ' ' + (button.getAttribute('aria-label') || '')).replace(/\s+/g, ' ');
      if (/显示原文|Show original|翻译自|Translated from/i.test(label)) return true;
    }
    return false;
  }

                                                                                
                                                                                
                                                                              
                                                     
  function extractDisplayedText(article, meta) {
    const seen = new Set();
    const candidates = [];
    const add = (el) => {
      if (!el || seen.has(el) || !isOwn(el, article)) return;
      if (el.closest('.xpc-actions') || el.closest('[data-testid="User-Name"]')) return;
      seen.add(el);
      candidates.push(el);
    };
    for (const el of article.querySelectorAll('[data-testid="tweetText"]')) add(el);
    for (const el of article.querySelectorAll('div[dir="auto"][lang], div[dir="auto"][class*="whitespace-pre-wrap"], div[class*="whitespace-pre-wrap"][dir="auto"], div[lang][class*="whitespace-pre-wrap"]')) add(el);

    const textOf = (el) => cleanMultiline(el.innerText != null && el.innerText !== '' ? el.innerText : (el.textContent || ''));
    const leaf = candidates.filter((el) => {
      const text = textOf(el);
      if (!text) return false;
      return !candidates.some((other) => other !== el && el.contains(other) && textOf(other).length > 0);
    });
    const visible = leaf.filter(elementVisible);
    let pool = visible.length ? visible : leaf;

    if (pool.length && meta && meta.translatedText) {
      const wanted = normalizeForCompare(meta.translatedText);
      const hit = pool.find((el) => normalizeForCompare(textOf(el)) === wanted);
      if (hit) return { el: hit, text: textOf(hit) };
    }
    if (pool.length) {
      return { el: pool[0], text: textOf(pool[0]) };
    }

                                                                                 
                                                                               
    const articleRect = article.getBoundingClientRect();
    const generic = [...article.querySelectorAll('div[dir="auto"], div[lang]')].filter((el) => {
      if (!isOwn(el, article) || el.closest('.xpc-actions') || el.closest('[data-testid="User-Name"]')) return false;
      if (!elementVisible(el) || el.querySelector('button')) return false;
      const text = textOf(el);
      if (!text || text.length > 5000) return false;
      if (/^@[A-Za-z0-9_]{1,15}$/.test(text)) return false;
      const rect = el.getBoundingClientRect();
      return rect.top - articleRect.top > 55 || rect.height > 40;
    });
    if (!generic.length) return { el: null, text: '' };

    let best = null;
    let bestScore = -Infinity;
    for (const el of generic) {
      const text = textOf(el);
      let score = text.length;
      if (/whitespace-pre-wrap/.test(el.className || '')) score += 1000;
      if (/text-primary|text-lead|text-body/.test(el.className || '')) score += 100;
      if (/^(\d+[.,]?\d*[KMB]?|Views?|查看|次观看)$/i.test(text)) score -= 2000;
      if (text.includes('翻译自') || text.includes('Translated from')) score -= 1500;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    return best ? { el: best, text: textOf(best) } : { el: null, text: '' };
  }

  function findAlternateLangText(article, displayedText, sourceLanguage) {
    const target = normalizeForCompare(displayedText);
    const wantedLang = sourceLanguage ? String(sourceLanguage).toLowerCase().slice(0, 2) : null;
    for (const el of article.querySelectorAll('[lang]')) {
      if (!isOwn(el, article) || el.closest('.xpc-actions') || el.closest('[data-testid="User-Name"]')) continue;
      const lang = String(el.getAttribute('lang') || '').toLowerCase();
      if (wantedLang && lang && !lang.startsWith(wantedLang)) continue;
      const text = cleanMultiline(el.textContent || '');
      if (!text || normalizeForCompare(text) === target) continue;
      return text;
    }
    return null;
  }

  function extractTextInfo(article, meta) {
    const markers = hasTranslationMarkers(article);
    const { el, text: domText } = extractDisplayedText(article, meta);
    const apiOriginal = meta && meta.originalText ? cleanMultiline(meta.originalText) : '';
    const apiTranslated = meta && meta.translatedText ? cleanMultiline(meta.translatedText) : '';
    const normalizedDom = normalizeForCompare(domText);

    let shown = markers;
    if (!shown && apiTranslated && normalizedDom
      && normalizedDom === normalizeForCompare(apiTranslated)
      && normalizedDom !== normalizeForCompare(apiOriginal)) {
      shown = true;
    }

    let original = '';
    let translated = null;
    let originalSource = 'none';

    if (shown) {
      translated = domText || apiTranslated || null;
      if (apiOriginal && normalizeForCompare(apiOriginal) !== normalizeForCompare(translated || '')) {
        original = apiOriginal;
        originalSource = 'api';
      } else {
        const alternate = findAlternateLangText(article, domText, meta && meta.originalLanguage);
        if (alternate && normalizeForCompare(alternate) !== normalizeForCompare(translated || '')) {
          original = alternate;
          originalSource = 'dom-hidden';
        } else if (apiOriginal) {
          original = apiOriginal;
          originalSource = 'api';
        }
      }
    } else {
      original = domText || apiOriginal || '';
      originalSource = domText ? 'dom' : (apiOriginal ? 'api' : 'none');
    }

    const domLang = el ? el.getAttribute('lang') : null;
    const originalLanguage = (meta && meta.originalLanguage) || domLang || null;
    let translatedLanguage = null;
    if (shown) {
      translatedLanguage = (meta && meta.translatedLanguage) || document.documentElement.lang
        || String(navigator.language || '').split('-')[0] || null;
    }

    const cleanTranslated = translated ? cleanMultiline(translated) : '';
    return {
      text: {
        original: cleanMultiline(original),
        translated: cleanTranslated || null,
        originalLanguage: originalLanguage ? String(originalLanguage) : null,
        translatedLanguage: translatedLanguage ? String(translatedLanguage) : null,
        translationSource: shown ? 'X (Grok)' : null,
        displayed: shown ? 'translated' : 'original',
        originalSource,
      },
      translationShown: shown,
    };
  }

  function looksAbsoluteDateText(value) {
    const text = oneLine(value);
    if (!text) return false;
    return /\d{4}/.test(text) || /[年月日]/.test(text)
      || /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(text);
  }

  function formatLocalDateTime(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

                                                                          
                                                                      
  function snowflakeToIso(id) {
    try {
      const ms = Number(BigInt(String(id)) >> 22n) + 1288834974657;
      const date = new Date(ms);
      if (Number.isNaN(date.getTime())) return null;
      if (date.getFullYear() < 2006 || date.getTime() > Date.now() + 24 * 60 * 60 * 1000) return null;
      return date.toISOString();
    } catch {
      return null;
    }
  }

  function extractImages(article, tweetId) {
    const seen = new Set();
    const images = [];
    for (const img of article.querySelectorAll('img')) {
      if (!isOwn(img, article)) continue;
      const raw = img.getAttribute('src') || img.currentSrc || img.src || '';
      const match = raw.match(MEDIA_URL_RE);
      if (!match) continue;
      const mediaId = match[1];
      if (seen.has(mediaId)) continue;

                                                                                   
                                                                              
      const link = img.closest('a[href*="/status/"]');
      if (link && tweetId) {
        const linkInfo = parseStatusHref(link.getAttribute('href') || '');
        if (linkInfo && linkInfo.id !== tweetId) continue;
      }

      let originalUrl;
      let largeUrl;
      try {
        const url = new URL(raw, location.href);
        url.searchParams.set('name', 'orig');
        originalUrl = url.href;
        url.searchParams.set('name', 'large');
        largeUrl = url.href;
      } catch {
        continue;
      }

      seen.add(mediaId);
      images.push({
        index: images.length + 1,
        mediaId,
        originalUrl,
        largeUrl,
        alt: oneLine(img.getAttribute('alt') || ''),
        width: img.naturalWidth > 0 ? img.naturalWidth : null,
        height: img.naturalHeight > 0 ? img.naturalHeight : null,
      });
    }
    return images;
  }

                                                                          
                                                                           
                                                                          

                                                                            
                                                                                
                                                                           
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

  function sanitizeVariants(rawVariants) {
    const seen = new Set();
    const variants = [];
    if (!Array.isArray(rawVariants)) return variants;
    for (const raw of rawVariants.slice(0, 24)) {
      const rawUrl = typeof raw === 'string' ? raw : (raw && typeof raw.url === 'string' ? raw.url : '');
      const url = normalizeVideoUrl(rawUrl);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const bitrate = Number(raw && typeof raw === 'object' ? raw.bitrate : 0);
      variants.push({ url, bitrate: Number.isFinite(bitrate) && bitrate > 0 ? Math.round(bitrate) : 0 });
    }
    return sortVideoVariants(variants).slice(0, MAX_MEDIA_VARIANTS);
  }

  function sortHlsVariants(variants) {
    return variants.slice().sort((a, b) => (
      (b.bitrate - a.bitrate)
      || a.url.localeCompare(b.url)
    ));
  }

  function sanitizeHlsVariants(rawVariants) {
    const seen = new Set();
    const variants = [];
    if (!Array.isArray(rawVariants)) return variants;
    for (const raw of rawVariants.slice(0, 24)) {
      const rawUrl = typeof raw === 'string' ? raw : (raw && typeof raw.url === 'string' ? raw.url : '');
      const url = normalizeHlsUrl(rawUrl);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const bitrate = Number(raw && typeof raw === 'object' ? raw.bitrate : 0);
      variants.push({ url, bitrate: Number.isFinite(bitrate) && bitrate > 0 ? Math.round(bitrate) : 0 });
    }
    return sortHlsVariants(variants).slice(0, MAX_HLS_VARIANTS);
  }

  function positiveNumber(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

                                                                              
                                                                
  function isPbsImageUrl(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return false;
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' && url.hostname.toLowerCase() === 'pbs.twimg.com';
    } catch {
      return false;
    }
  }

  function normalizeApiMedia(raw, index) {
    if (!raw || typeof raw !== 'object') return null;
    const type = raw.type === 'gif' || raw.type === 'animated_gif'
      ? 'gif'
      : raw.type === 'video' ? 'video' : null;
    if (!type) return null;
    const variants = sanitizeVariants(raw.variants);
    const hlsVariants = sanitizeHlsVariants(raw.hlsVariants);
    const best = variants[0] || null;
    const bestHls = hlsVariants[0] || null;
    const hasHls = raw.hasHls === true || hlsVariants.length > 0;
    const downloadable = Boolean(best) || hlsVariants.length > 0;
    let reason = null;
    if (!downloadable) {
      reason = hasHls ? 'hls_unavailable' : 'no_mp4';
    }
    return {
      index,
      type,
      mediaId: raw.mediaId ? String(raw.mediaId) : null,
      width: positiveNumber(raw.width),
      height: positiveNumber(raw.height),
      durationMs: positiveNumber(raw.durationMs),
      altText: typeof raw.altText === 'string' && raw.altText.trim() ? raw.altText.trim().slice(0, 300) : null,
      posterUrl: isPbsImageUrl(raw.posterUrl) ? raw.posterUrl : null,
      variants,
      hlsVariants,
      source: 'api',
      sourceUrl: best ? best.url : (bestHls ? bestHls.url : null),
      bitrate: best ? best.bitrate : (bestHls && bestHls.bitrate ? bestHls.bitrate : null),
      hasHls,
      downloadable,
      reason: downloadable ? (best ? null : 'hls_only') : reason,
    };
  }

     
                                                                                
                                                                              
                                                                              
                                                                                 
                                                                    
     
  function extractMedia(article, tweetId, meta) {
    const items = [];
    const apiMedia = meta && Array.isArray(meta.media) ? meta.media : [];
    for (const raw of apiMedia.slice(0, MAX_MEDIA_ITEMS)) {
      const item = normalizeApiMedia(raw, items.length + 1);
      if (item) items.push(item);
    }
    if (items.length) return items;

    const seen = new Set();
    for (const video of article.querySelectorAll('video')) {
      if (!isOwn(video, article)) continue;
      const link = video.closest('a[href*="/status/"]');
      if (link && tweetId) {
        const info = parseStatusHref(link.getAttribute('href') || '');
        if (info && info.id !== tweetId) continue;
      }
      const urls = [];
      const addUrl = (raw) => {
        const url = normalizeVideoUrl(raw);
        if (url && !urls.includes(url)) urls.push(url);
      };
      addUrl(video.currentSrc || video.getAttribute('src') || '');
      for (const source of video.querySelectorAll('source[src]')) addUrl(source.getAttribute('src') || '');

      const poster = video.getAttribute('poster') || '';
      const posterUrl = isPbsImageUrl(poster) ? poster : null;
      const type = /tweet_video/i.test(poster) || urls.some((url) => /tweet_video/i.test(url)) ? 'gif' : 'video';
      const key = posterUrl || urls[0] || `video-${items.length}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const variants = urls.map((url) => ({ url, bitrate: 0 }));
      const width = positiveNumber(video.videoWidth);
      const height = positiveNumber(video.videoHeight);
      const durationSeconds = positiveNumber(video.duration);
      items.push({
        index: items.length + 1,
        type,
        mediaId: null,
        width: width ? Math.round(width) : null,
        height: height ? Math.round(height) : null,
        durationMs: durationSeconds ? Math.round(durationSeconds * 1000) : null,
        altText: null,
        posterUrl,
        variants,
        hlsVariants: [],
        source: 'dom',
        sourceUrl: variants[0] ? variants[0].url : null,
        bitrate: variants[0] ? variants[0].bitrate : null,
        hasHls: false,
        downloadable: variants.length > 0,
        reason: variants.length ? null : 'url_unavailable',
      });
      if (items.length >= MAX_MEDIA_ITEMS) break;
    }
    return items;
  }

  function scrape(article) {
    const ident = identifyTweet(article);
    const meta = getTweetMeta(ident.id);
    const handle = ident.handle || (meta && meta.handle) || null;
    const displayName = ident.displayName || (meta && meta.name) || handle || '';
    const tweetUrl = ident.id ? `https://x.com/${handle || 'i'}/status/${ident.id}` : null;
    const authorId = meta && meta.authorId && /^\d{5,25}$/.test(String(meta.authorId)) ? String(meta.authorId) : null;

    let postedAt = null;
    let postedAtSource = null;
                                                                                  
                                                                   
    if (meta && meta.createdAt) {
      const date = new Date(meta.createdAt);
      if (!Number.isNaN(date.getTime())) { postedAt = date.toISOString(); postedAtSource = 'api'; }
    }
    if (!postedAt && ident.postedAt) { postedAt = ident.postedAt; postedAtSource = 'dom'; }
    const postedAtRaw = ident.postedAtText || '';
    if (!postedAt && ident.id) {
      const iso = snowflakeToIso(ident.id);
      if (iso) { postedAt = iso; postedAtSource = 'tweet-id'; }
    }
    let postedAtText = postedAtRaw;
    if (postedAt && (!postedAtRaw || !looksAbsoluteDateText(postedAtRaw))) {
      postedAtText = formatLocalDateTime(postedAt);
    }

    const textInfo = extractTextInfo(article, meta);
    return {
      ...ident,
      handle,
      displayName,
      tweetUrl,
      authorId,
      postedAt,
      postedAtText,
      postedAtRaw: postedAtRaw || null,
      postedAtSource,
      text: textInfo.text,
      translationShown: textInfo.translationShown,
      images: extractImages(article, ident.id),
      media: extractMedia(article, ident.id, meta),
      pageUrl: location.href,
      scrapedAt: new Date().toISOString(),
    };
  }

                                                                          
                                                                           
                                                                          

  const articleState = new WeakMap();
  const ACTION_LABEL_RE = /(reply|repost|like|bookmark|share|回复|转发|赞|喜欢|收藏|书签|分享)/i;

  function findActionGroup(article) {
    const groups = [...article.querySelectorAll('[role="group"]')]
      .filter((group) => group.closest('article') === article);
    let best = null;
    let bestScore = 0;
    for (const group of groups) {
      let score = 0;
      if (ACTION_LABEL_RE.test(group.getAttribute('aria-label') || '')) score += 2;
      for (const button of group.querySelectorAll('button')) {
        const label = [
          button.getAttribute('aria-label') || '',
          button.getAttribute('data-testid') || '',
          button.getAttribute('data-engagement-action') || '',
        ].join(' ');
        if (ACTION_LABEL_RE.test(label)) score += 1;
        if (button.getAttribute('data-engagement-action')) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        best = group;
      }
    }
    if (best && bestScore >= 2) return best;
    return groups.find((group) => group.querySelectorAll('button').length >= 3) || null;
  }

     
                                                                       
    
                                                                            
                                                                               
                                                                                
                                                                               
                                       
    
                                                                                   
                                                                         
                                                                         
                                                   
                                                                       
     
  function resolveTweetTarget(article) {
    if (!article || !article.isConnected) return null;
    if (findActionGroup(article)) return article;
    let best = null;
    let bestDepth = Infinity;
    for (const nested of article.querySelectorAll('article')) {
      if (!findActionGroup(nested)) continue;
      let depth = 0;
      let parent = nested.parentElement;
      while (parent && parent !== article) {
        if (parent.tagName === 'ARTICLE') depth += 1;
        parent = parent.parentElement;
      }
      if (depth < bestDepth) {
        best = nested;
        bestDepth = depth;
      }
    }
    return best;
  }

                                                                          
                                                                      
                                                                          

  function getNativeLikeButton(article) {
    const group = findActionGroup(article);
    if (!group) return null;
    const buttons = [...group.querySelectorAll('button')].filter((b) => !b.classList.contains('xpc-btn'));
    let button = buttons.find((b) => {
      const testid = b.getAttribute('data-testid');
      return testid === 'like' || testid === 'unlike';
    });
    if (!button) button = buttons.find((b) => b.closest('[data-engagement-action="like"]'));
    if (!button) {
      button = buttons.find((b) => {
        const label = [(b.getAttribute('aria-label') || ''), (b.innerText || '')].join(' ');
        return /(^|[\s.])(likes?|liked|unlike|喜欢|已喜欢|赞|已赞)(?=$|[\s.])/i.test(label)
          && !/(reply|repost|retweet|bookmark|share|回复|转发|书签|分享)/i.test(label);
      });
    }
    return button || null;
  }

  function likeButtonState(button) {
    if (!button) return { liked: false, disabled: false };
    const pressed = button.getAttribute('aria-pressed');
    const testid = button.getAttribute('data-testid') || '';
    const label = ((button.getAttribute('aria-label') || '') + ' ' + (button.innerText || '')).toLowerCase();
    const liked = pressed === 'true' || testid === 'unlike'
      || /\bunlike\b|\bliked\b|已喜欢|已赞|取消喜欢|取消点赞/.test(label);
    const disabled = button.disabled === true || button.getAttribute('aria-disabled') === 'true';
    return { liked, disabled };
  }

  function isProbablyLoggedOut() {
                                                                               
                                                         
    const loggedInSignals = document.querySelector(
      '[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="SideNav_NewTweet_Button"], [data-testid="tweetButtonInline"], a[href="/compose/post"]',
    );
    if (loggedInSignals && elementVisible(loggedInSignals)) return false;
    for (const el of document.querySelectorAll('a[aria-label], button[aria-label]')) {
      if (!elementVisible(el)) continue;
      const label = (el.getAttribute('aria-label') || '').trim();
      if (/^(Post|发帖|发推)$/i.test(label)) return false;
    }
    for (const link of document.querySelectorAll('a[href]')) {
      const href = link.getAttribute('href') || '';
      if (!/^\/(login|signup|i\/flow\/login)/.test(href)) continue;
      if (elementVisible(link)) return true;
    }
    for (const el of document.querySelectorAll('button, [role="button"]')) {
      if (!elementVisible(el)) continue;
      const label = ((el.innerText || '') + ' ' + (el.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
      if (/^(log in|sign up|登录|注册|登入|註冊)(\s|$|[。.!！])/i.test(label)) return true;
    }
    for (const el of document.querySelectorAll('div, section, span')) {
      if (!elementVisible(el)) continue;
      const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (text.length <= 120 && /log in or sign up for x|登录或注册|登入或註冊/i.test(text)) return true;
    }
    return false;
  }

                                                                        
                                                                              
  async function ensureLiked(article) {
    const at = new Date().toISOString();
    const base = { wasLiked: null, attempted: false, at, error: null };
    if (isProbablyLoggedOut()) return { status: 'skipped_logged_out', ...base };
    const button = getNativeLikeButton(article);
    if (!button) return { status: 'unavailable', ...base, error: '未找到本帖的爱心按钮' };
    const initial = likeButtonState(button);
    if (initial.liked) return { status: 'already_liked', ...base, wasLiked: true };
    if (initial.disabled) return { status: 'unavailable', ...base, wasLiked: false, error: '爱心按钮当前不可用' };

    try {
      button.click();
    } catch (err) {
      return { status: 'failed', ...base, wasLiked: false, attempted: true, error: (err && err.message) || String(err) };
    }

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      await sleep(160);
      const current = getNativeLikeButton(article);
      if (current && likeButtonState(current).liked) {
        return { status: 'liked', ...base, wasLiked: false, attempted: true };
      }
    }
    return { status: 'failed', ...base, wasLiked: false, attempted: true, error: '点击后 5 秒内未确认爱心点亮' };
  }

  function refreshActions(article) {
    const state = articleState.get(article);
    if (!state || state.busy) return;
    try {
      const ident = identifyTweet(article);
      const count = extractImages(article, ident.id).length;
      const media = extractMedia(article, ident.id, getTweetMeta(ident.id));
      const mp4Count = media.filter((item) => Array.isArray(item.variants) && item.variants.length > 0).length;
      const hlsOnlyCount = media.filter((item) => !(Array.isArray(item.variants) && item.variants.length)
        && Array.isArray(item.hlsVariants) && item.hlsVariants.length > 0).length;
      const hlsActionable = settings.hlsMerge ? hlsOnlyCount : 0;
      const mediaActionable = mp4Count + hlsActionable;
      const gifActionable = media.some((item) => item.type === 'gif'
        && ((Array.isArray(item.variants) && item.variants.length > 0)
          || (settings.hlsMerge && Array.isArray(item.hlsVariants) && item.hlsVariants.length > 0)));
      state.imageCount = count;
      state.mediaCount = media.length;
      const badge = state.badge;
      if (badge) {
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.hidden = count === 0;
      }
      const quality = settings.original ? '原图' : '大图';
      const metaLabel = settings.meta ? ' + 文案' : '';
      const imagesTip = count
        ? `下载本帖图片（${count} 张${quality}；Helper 模式下已有会跳过）`
        : media.length
          ? '本帖没有可下载的照片；视频/GIF 请在弹窗开启「保存视频/GIF」（仅 HLS 时还需「HLS 合并」）后用一键收藏保存'
          : '本帖没有可下载的图片（暂不支持视频/GIF）';
      let allTip = count
        ? `一键收藏：截图 + ${count} 张${quality}${metaLabel}`
        : `一键收藏：截图${metaLabel}`;
      if (media.length) {
        if (settings.saveMedia && mediaActionable) {
          const gifExtra = settings.gifConvert && gifActionable ? ' + 额外 GIF' : '';
          const hlsExtra = settings.hlsMerge && hlsOnlyCount > 0 ? '/HLS' : '';
          const hlsHint = hlsOnlyCount > 0 && !settings.hlsMerge
            ? `；另有 ${hlsOnlyCount} 个仅 HLS（需开启 HLS 合并）`
            : '';
          allTip = `${count
            ? `一键收藏：截图 + ${count} 张${quality} + ${mediaActionable} 个视频/GIF`
            : `一键收藏：截图 + ${mediaActionable} 个视频/GIF`}${metaLabel}（MP4${hlsExtra}${gifExtra}，需 Helper）${hlsHint}`;
        } else if (settings.saveMedia) {
          const hlsHint = hlsOnlyCount > 0 && !settings.hlsMerge ? '；仅 HLS 的视频需开启 HLS 合并' : '';
          allTip = `${allTip}（视频/GIF 暂无可用 MP4${hlsHint}）`;
        } else {
          allTip = `${allTip}（视频/GIF 未开启）`;
        }
      }
      const imagesButton = state.buttons.images;
      imagesButton.setAttribute('data-tip', imagesTip);
      imagesButton.setAttribute('aria-label', imagesTip);
      imagesButton.classList.toggle('xpc-off', count === 0);
      const allButton = state.buttons.all;
      allButton.setAttribute('data-tip', allTip);
      allButton.setAttribute('aria-label', allTip);
    } catch {
                                                              
    }
  }

  function injectToolbar(article, options = {}) {
    if (!article.isConnected) return;
                                                                          
                                                                                
    if (!options.allowNested && article.parentElement && article.parentElement.closest('article')) return;

    const group = findActionGroup(article);
    if (!group) return;

    const state = articleState.get(article);
    if (state && state.group === group && state.actions.isConnected && group.contains(state.actions)) return;

    if (state && state.actions.isConnected) state.actions.remove();
    for (const stray of article.querySelectorAll('[data-xpc-actions]')) stray.remove();

    const actions = document.createElement('div');
    actions.className = 'xpc-actions';
    actions.setAttribute('data-xpc-actions', '');

    const buttons = {};
    const defs = [
      ['screenshot', ICONS.screenshot, '截图本帖（Helper 模式下为重新截图并更新收藏）'],
      ['images', ICONS.images, '下载/补全本帖图片（Helper 模式下已有会跳过）'],
      ['all', ICONS.all, '一键收藏：截图 + 原图 + 文案'],
    ];
    for (const [action, icon, tip] of defs) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'xpc-btn';
      button.setAttribute('data-xpc-action', action);
      button.setAttribute('data-tip', tip);
      button.setAttribute('aria-label', tip);
      button.innerHTML = icon + SPINNER_HTML + (action === 'images' ? '<span class="xpc-badge" hidden></span>' : '');
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        hideTooltip();
        handleAction(article, action);
      });
      button.addEventListener('pointerdown', (event) => event.stopPropagation());
      button.addEventListener('mouseenter', () => scheduleTooltip(button));
      button.addEventListener('mouseleave', hideTooltip);
      button.addEventListener('focus', () => showTooltipNow(button));
      button.addEventListener('blur', hideTooltip);
      actions.appendChild(button);
      buttons[action] = button;
    }

    actions.addEventListener('mouseenter', () => refreshActions(article));
    group.appendChild(actions);

                                                                           
    try {
      const reference = group.querySelector('button:not(.xpc-btn)');
      if (reference) {
        const color = getComputedStyle(reference).color;
        if (color && color !== 'rgba(0, 0, 0, 0)') actions.style.setProperty('--xpc-muted', color);
      }
    } catch {                }

    articleState.set(article, {
      article,
      group,
      actions,
      buttons,
      badge: buttons.images.querySelector('.xpc-badge'),
      imageCount: 0,
      busy: false,
    });
    refreshActions(article);
  }

                                                                          
                                                                           
                                                                          

                                                                              
                                                                                 
                                                                               
                                                                              
  const GALLERY_STYLE_ID = 'xpc-gallery-style';
  const GALLERY_CSS = [
    '.xpc-gal-unabs { position: relative !important; inset: auto !important; }',
    '.xpc-gal-unpad { height: auto !important; min-height: 0 !important; padding-bottom: 0 !important; aspect-ratio: auto !important; }',
    '.xpc-gal-unheight { height: auto !important; max-height: none !important; overflow: visible !important; }',
    '.xpc-gal-unmargin { margin-left: 0 !important; margin-right: 0 !important; width: 100% !important; max-width: 100% !important; }',
    '.xpc-gal-hide { display: none !important; }',
    '.xpc-gal-scroller { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 2px !important; box-sizing: border-box !important; width: 100% !important; max-width: 100% !important; height: auto !important; max-height: none !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; scroll-snap-type: none !important; overscroll-behavior: auto !important; }',
    '.xpc-gal-slide { width: auto !important; min-width: 0 !important; height: auto !important; min-height: 0 !important; max-height: none !important; flex: none !important; aspect-ratio: 1 / 1 !important; border-radius: 16px !important; overflow: hidden !important; scroll-snap-align: none !important; }',
    '.xpc-gal-slide img { display: block !important; width: 100% !important; height: 100% !important; object-fit: cover !important; }',
  ].join('\n');

  function findGalleryScrollers(article) {
    const found = [];
    for (const img of article.querySelectorAll('img')) {
      if (!isOwn(img, article)) continue;
      if (!MEDIA_URL_RE.test(img.getAttribute('src') || img.currentSrc || '')) continue;
      let node = img.parentElement;
      while (node && node !== article) {
        const style = getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 8) {
          const kids = [...node.children];
          const mediaKids = kids.filter((kid) => [...kid.querySelectorAll('img')].some((im) => {
            return isOwn(im, article) && MEDIA_URL_RE.test(im.getAttribute('src') || im.currentSrc || '');
          }));
          if (mediaKids.length >= 2 && mediaKids.length === kids.length) {
            if (!found.some((entry) => entry.scroller === node)) {
              found.push({ scroller: node, savedLeft: node.scrollLeft });
            }
            break;
          }
        }
        node = node.parentElement;
      }
    }
    return found;
  }

  function expandGalleries(article) {
    const scrollers = findGalleryScrollers(article);
    if (!scrollers.length) return null;

    let styleEl = document.getElementById(GALLERY_STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = GALLERY_STYLE_ID;
      styleEl.textContent = GALLERY_CSS;
      (document.head || document.documentElement).appendChild(styleEl);
    }

    const tagged = [];
    const tag = (el, cls) => {
      if (!el || el === article || el === document.body || el === document.documentElement) return;
      if (el.classList.contains(cls)) return;
      el.classList.add(cls);
      tagged.push([el, cls]);
    };

    for (const item of scrollers) {
      const scroller = item.scroller;
      tag(scroller, 'xpc-gal-scroller');
      for (const child of scroller.children) tag(child, 'xpc-gal-slide');

      let node = scroller.parentElement;
      while (node && node !== article) {
        const style = getComputedStyle(node);
        if (style.position === 'absolute' || style.position === 'fixed') tag(node, 'xpc-gal-unabs');
        if (parseFloat(style.paddingBottom) > 20) tag(node, 'xpc-gal-unpad');
        if (style.height !== 'auto' && style.overflow === 'hidden' && parseFloat(style.height) > 80) {
          tag(node, 'xpc-gal-unheight');
        }
        if (parseFloat(style.marginLeft) < 0 || parseFloat(style.marginRight) < 0) {
          tag(node, 'xpc-gal-unmargin');
        }
        node = node.parentElement;
      }

                                                                                 
                                                                                   
      let root = scroller.parentElement;
      for (let depth = 0; depth < 4 && root && root !== article; depth += 1) {
        const arrowSiblings = [...root.children].filter((sibling) => {
          if (sibling === scroller || sibling.contains(scroller)) return false;
          const style = getComputedStyle(sibling);
          return (style.position === 'absolute' || style.position === 'fixed')
            && sibling.querySelector('button') && !sibling.querySelector('img');
        });
        if (arrowSiblings.length) {
          for (const sibling of arrowSiblings) tag(sibling, 'xpc-gal-hide');
          break;
        }
        root = root.parentElement;
      }
    }

    return { scrollers, tagged };
  }

  function restoreGalleries(state) {
    if (!state) return;
    for (const [el, cls] of state.tagged) {
      try { el.classList.remove(cls); } catch {                        }
    }
    const styleEl = document.getElementById(GALLERY_STYLE_ID);
    if (styleEl) styleEl.remove();
    for (const item of state.scrollers) {
      try { item.scroller.scrollLeft = item.savedLeft; } catch {              }
    }
  }

                                                                              
                                                                             
                                                                              
                                                                           
                                                                             
                                                                             
                                                                          
  function hideCaptureOverlays(article, clip) {
    const hidden = [];
    const seen = new Set();
    const hide = (el) => {
      if (!el || el === article || el === document.body || el === document.documentElement) return;
      if (seen.has(el) || el.classList.contains('xpc-capture-overlay-hidden')) return;
      el.classList.add('xpc-capture-overlay-hidden');
      seen.add(el);
      hidden.push(el);
    };
    if (!clip) return hidden;

                                                                               
                                                                          
                                                                         
    let node = article;
    while (node && node !== document.body && node.parentElement) {
      const parent = node.parentElement;
      for (const sibling of parent.children) {
        if (sibling === node) continue;
        if (/^(SCRIPT|STYLE|LINK|META|TEMPLATE|NOSCRIPT)$/.test(sibling.tagName)) continue;
        hide(sibling);
      }
      node = parent;
    }

                                                                           
                                                                              
                                                 
    const sx = window.scrollX;
    for (const el of document.body.querySelectorAll('*')) {
      if (el === article || article.contains(el) || el.contains(article)) continue;
      if (el.closest('.xpc-actions, .xpc-toast-stack, .xpc-tooltip, .xpc-capture-overlay-hidden')) continue;
      let style;
      try { style = getComputedStyle(el); } catch { continue; }
      if (style.position !== 'fixed' && style.position !== 'sticky') continue;
      if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const left = rect.left + sx;
      const right = left + rect.width;
      const overlapX = Math.min(right, clip.x + clip.width) - Math.max(left, clip.x);
      if (overlapX > 0) hide(el);
    }
    return hidden;
  }

  let captureTail = Promise.resolve();
  function enqueueCapture(task) {
    const run = captureTail.then(task, task);
    captureTail = run.then(() => {}, () => {});
    return run;
  }

  function waitForImage(img, timeoutMs) {
    if (img.complete && img.naturalWidth > 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      let done = false;
      let timer = 0;
      const finish = (ok) => {
        if (done) return;
        done = true;
        img.removeEventListener('load', onLoad);
        img.removeEventListener('error', onError);
        clearTimeout(timer);
        resolve(ok);
      };
      const onLoad = () => finish(true);
      const onError = () => finish(false);
      img.addEventListener('load', onLoad);
      img.addEventListener('error', onError);
      timer = setTimeout(() => finish(img.complete && img.naturalWidth > 0), timeoutMs);
      if (img.complete) finish(img.naturalWidth > 0);
    });
  }

  async function preloadArticleImages(article) {
    const allImages = [...article.querySelectorAll('img')].filter((img) => isOwn(img, article));
    const mediaImages = allImages.filter((img) => {
      const src = img.getAttribute('src') || img.currentSrc || '';
      return MEDIA_URL_RE.test(src);
    });

                                                                                 
                                                                                 
    for (const img of mediaImages) {
      if (img.complete && img.naturalWidth > 0) continue;
      const restore = [];
      let node = img.parentElement;
      while (node && node !== document.documentElement) {
        if (node.scrollWidth > node.clientWidth + 4) {
          const style = getComputedStyle(node);
          if (/(auto|scroll)/.test(style.overflowX)) restore.push([node, node.scrollLeft]);
        }
        node = node.parentElement;
      }
      const savedX = window.scrollX;
      const savedY = window.scrollY;
      try { img.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {
        try { img.scrollIntoView(); } catch {              }
      }
      await waitForImage(img, 3200);
      for (const [el, left] of restore) {
        try { el.scrollLeft = left; } catch {              }
      }
      try { window.scrollTo(savedX, savedY); } catch {              }
    }

                                                                           
    const deadline = Date.now() + 1200;
    while (Date.now() < deadline) {
      if (!allImages.some((img) => !img.complete)) break;
      await sleep(120);
    }
  }

  function computeClip(article) {
    const rect = article.getBoundingClientRect();
    const sx = window.scrollX;
    const sy = window.scrollY;
    const doc = document.documentElement;
    const body = document.body;
    const docWidth = Math.max(doc.scrollWidth, body ? body.scrollWidth : 0);
    const docHeight = Math.max(doc.scrollHeight, body ? body.scrollHeight : 0);
                                                                                   
                                                                                 
                                                                  
    const x = Math.max(0, Math.round(rect.left + sx - 8));
    const y = Math.max(0, Math.round(rect.top + sy));
    const right = Math.min(Math.round(docWidth), Math.round(rect.right + sx + 8));
    const bottom = Math.min(Math.round(docHeight), Math.round(rect.bottom + sy));
    return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
  }

  async function capturePost(article, folder, toast) {
    const html = document.documentElement;
    const previousScroll = { x: window.scrollX, y: window.scrollY };
    let galleries = null;
    let hiddenOverlays = [];
    hideTooltip();
    html.classList.add('xpc-capturing');
    try {
      toast.set({ kind: 'progress', title: '正在截图本帖…', detail: '正在等待图片加载完整…' });
      try {
        await Promise.race([document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve(), sleep(1500)]);
      } catch {                                }

                                                                               
                                                                               
                                                                     
      galleries = expandGalleries(article);
      if (galleries) {
        await nextFrames(2);
        await sleep(100);
      }

      await preloadArticleImages(article);

      const clip = computeClip(article);
      if (clip.width < 20 || clip.height < 20) throw new Error('没有找到可截图的内容区域，请刷新页面后重试。');

                                                                               
                                                                               
                                                          
      hiddenOverlays = hideCaptureOverlays(article, clip);
      if (hiddenOverlays.length) {
        await nextFrames(2);
        await sleep(80);
      }

      let scale = Math.min(Number(settings.scale) || 2, MAX_DIMENSION / clip.width, MAX_DIMENSION / clip.height);
      scale = Math.floor(scale * 100) / 100;
      if (!Number.isFinite(scale) || scale < MIN_SCALE) {
        throw new Error('本帖内容过长，超出了一次截图可处理的尺寸。');
      }

      await nextFrames(3);
      await sleep(80);
      toast.set({ kind: 'progress', title: '正在截图本帖…', detail: '正在分段生成高清 PNG…' });
                                                                              
                                                                               
                                                                                
      const result = await sendBackground(
        { type: 'XPC_CAPTURE', region: clip, scale, folder, fileName: 'post.png' },
        120000,
        '截图超时，请重试。',
      );
      if (!result.ok) throw new Error(result.error || '截图失败');
      return { ...result, hiddenOverlays: hiddenOverlays.length };
    } finally {
      for (const el of hiddenOverlays) {
        try { el.classList.remove('xpc-capture-overlay-hidden'); } catch {              }
      }
      restoreGalleries(galleries);
      html.classList.remove('xpc-capturing');
      try { window.scrollTo(previousScroll.x, previousScroll.y); } catch {              }
    }
  }

  async function helperCapturePost(scraped, folder, toast, autoLike, options = {}) {
    toast.set({
      kind: 'progress',
      title: '正在截图本帖…',
      detail: '本地 Helper 正在后台渲染整帖，当前页面保持不动…',
    });
    const text = scraped.text && typeof scraped.text === 'object'
      ? scraped.text
      : { original: '', translated: null, displayed: 'original' };
    const result = await sendBackground({
      type: 'XPC_HELPER_SCREENSHOT',
      folder,
      fileName: options.fileName || 'post.png',
      scale: settings.scale,
      tweetId: scraped.id || null,
      tweetUrl: scraped.tweetUrl || null,
      expectLiked: !!(autoLike && (autoLike.status === 'liked' || autoLike.status === 'already_liked')),
      overwrite: options.overwrite === true,
      display: {
        displayed: text.displayed === 'translated' ? 'translated' : 'original',
        original: text.original || '',
        translated: text.translated || null,
        originalLanguage: text.originalLanguage || null,
        translatedLanguage: text.translatedLanguage || null,
      },
    }, 190000, '本地 Helper 截图超时，请重试。');
    if (!result.ok) throw new Error(result.error || '本地 Helper 截图失败');
    return result;
  }

                                                                          
                                                                           
                                                                          

                                                                            
                                                                             
                                                                                
  function inspectArchive(folder, tweetId) {
    return sendBackground({
      type: 'XPC_HELPER_INSPECT',
      folder,
      tweetId: tweetId || null,
    }, 20000, '检查已有收藏超时。');
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function findExistingImageFile(files, index) {
    const numeric = Number(index);
    if (!Number.isInteger(numeric) || numeric <= 0) return null;
    const re = new RegExp(`^image_${numeric}(?: \\(\\d+\\))?\\.(?:jpe?g|png|webp|gif|avif|bmp|svg)$`, 'i');
    const basePrefix = `image_${numeric}.`;
    const matches = [...files.keys()]
      .filter((name) => re.test(name))
      .sort((a, b) => {
        const aBase = a.toLowerCase().startsWith(basePrefix) ? 0 : 1;
        const bBase = b.toLowerCase().startsWith(basePrefix) ? 0 : 1;
        return (aBase - bBase) || a.localeCompare(b);
      });
    return matches[0] || null;
  }

  function findExistingMediaFile(files, item) {
    const type = item && item.type === 'gif' ? 'gif' : 'video';
    const numeric = Number(item && item.index);
    if (!Number.isInteger(numeric) || numeric <= 0) return null;
    const exact = `${type}_${numeric}.mp4`;
    if (files.has(exact)) return exact;
    const re = new RegExp(`^${escapeRegExp(type)}_${numeric}(?: \\(\\d+\\))?\\.mp4$`, 'i');
    const matches = [...files.keys()].filter((name) => re.test(name)).sort((a, b) => a.localeCompare(b));
    return matches[0] || null;
  }

  function findExistingGifFile(files, index) {
    const numeric = Number(index);
    if (!Number.isInteger(numeric) || numeric <= 0) return null;
    const re = new RegExp(`^gif_${numeric}(?: \\(\\d+\\))?\\.gif$`, 'i');
    const basePrefix = `gif_${numeric}.`;
    const matches = [...files.keys()]
      .filter((name) => re.test(name))
      .sort((a, b) => {
        const aBase = a.toLowerCase().startsWith(basePrefix) ? 0 : 1;
        const bBase = b.toLowerCase().startsWith(basePrefix) ? 0 : 1;
        return (aBase - bBase) || a.localeCompare(b);
      });
    return matches[0] || null;
  }

  function numberOrNull(value) {
    if (value == null || value === '') return null;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  }

     
                                                                       
                                                                      
                                                                         
                        
                                                                             
                                                                              
                                                                                 
     
  function buildArchiveState(inspect, scraped) {
    const files = new Map();
    if (!inspect || !inspect.ok) {
      return {
        exists: false,
        files,
        snapshots: [],
        existingImages: new Map(),
        existingMedia: new Map(),
        existingGifs: new Map(),
      };
    }
    for (const entry of Array.isArray(inspect.files) ? inspect.files : []) {
      if (entry && typeof entry.name === 'string') files.set(entry.name, entry);
    }
    const scrapedId = scraped && scraped.id ? String(scraped.id) : null;
    const snapshots = (Array.isArray(inspect.snapshots) ? inspect.snapshots : [])
      .filter((snap) => snap && snap.meta && typeof snap.meta === 'object' && typeof snap.metaFile === 'string')
      .filter((snap) => {
        const id = snap.meta.tweet && snap.meta.tweet.id != null ? String(snap.meta.tweet.id) : null;
        return !scrapedId || !id || id === scrapedId;
      })
      .map((snap) => ({
        ...snap,
        at: Date.parse(snap.meta.savedAt) || Date.parse(snap.meta.capturedAt) || Number(snap.mtimeMs) || 0,
      }))
      .sort((a, b) => (b.at - a.at) || a.metaFile.localeCompare(b.metaFile));
    if (!snapshots.length) {
      return {
        exists: false,
        files,
        snapshots: [],
        existingImages: new Map(),
        existingMedia: new Map(),
        existingGifs: new Map(),
      };
    }

    const latest = snapshots[0];
    const metaFile = latest.metaFile;
    const textFile = latest.textFile || metaFile.replace(/\.json$/i, '.txt');

    let existingScreenshot = null;
    for (const snap of snapshots) {
      const shot = snap.meta.screenshot;
      if (shot && shot.status === 'saved' && shot.file && files.has(shot.file)) {
        existingScreenshot = shot;
        break;
      }
    }
    const latestShot = latest.meta.screenshot;
    const screenshotTarget = existingScreenshot
      ? existingScreenshot.file
      : (latestShot && typeof latestShot.file === 'string' && latestShot.file ? latestShot.file : 'post.png');

    const existingImages = new Map();
                                                                              
                                                                             
                                             
    for (const snap of snapshots) {
      for (const entry of Array.isArray(snap.meta.images) ? snap.meta.images : []) {
        const index = Number(entry && entry.index);
        if (!Number.isInteger(index) || existingImages.has(index)) continue;
        if (entry.status === 'saved' && entry.file && files.has(entry.file)) existingImages.set(index, entry);
      }
    }
    for (const image of Array.isArray(scraped.images) ? scraped.images : []) {
      const index = Number(image.index);
      if (!existingImages.has(index)) {
        const file = findExistingImageFile(files, index);
        if (file) {
          const info = files.get(file);
          existingImages.set(index, {
            index,
            status: 'saved',
            file,
            bytes: Number.isFinite(Number(info && info.bytes)) ? Number(info.bytes) : null,
            savedFrom: null,
            error: null,
          });
        }
      }
    }

    const existingMedia = new Map();
    for (const snap of snapshots) {
      for (const entry of Array.isArray(snap.meta.media) ? snap.meta.media : []) {
        const index = Number(entry && entry.index);
        if (!Number.isInteger(index) || existingMedia.has(index)) continue;
        if (entry.status === 'saved' && entry.file && files.has(entry.file)) existingMedia.set(index, entry);
      }
    }
    for (const item of Array.isArray(scraped.media) ? scraped.media : []) {
      const index = Number(item.index);
      if (!existingMedia.has(index)) {
        const file = findExistingMediaFile(files, item);
        if (file) {
          const info = files.get(file);
          existingMedia.set(index, {
            index,
            type: item.type === 'gif' ? 'gif' : 'video',
            status: 'saved',
            file,
            bytes: Number.isFinite(Number(info && info.bytes)) ? Number(info.bytes) : null,
            savedFrom: 'mp4',
            bitrate: item.bitrate ?? null,
            transport: 'existing',
            error: null,
          });
        }
      }
    }

                                                                           
                                                                              
                                                                            
                                             
    const existingGifs = new Map();
    for (const snap of snapshots) {
      for (const entry of Array.isArray(snap.meta.media) ? snap.meta.media : []) {
        const index = Number(entry && entry.index);
        if (!Number.isInteger(index) || existingGifs.has(index) || entry.type !== 'gif') continue;
        if (entry.gifStatus !== 'saved' || !entry.gifFile || !files.has(entry.gifFile)) continue;
        const info = files.get(entry.gifFile);
        existingGifs.set(index, {
          index,
          gifStatus: 'saved',
          gifFile: entry.gifFile,
          gifBytes: numberOrNull(info && info.bytes) ?? numberOrNull(entry.gifBytes),
          gifWidth: numberOrNull(entry.gifWidth),
          gifHeight: numberOrNull(entry.gifHeight),
          gifFps: numberOrNull(entry.gifFps),
          gifError: null,
        });
      }
    }
    for (const item of Array.isArray(scraped.media) ? scraped.media : []) {
      if (!item || item.type !== 'gif') continue;
      const index = Number(item.index);
      if (!Number.isInteger(index) || existingGifs.has(index)) continue;
      const file = findExistingGifFile(files, index);
      if (!file) continue;
      let savedMeta = null;
      for (const snap of snapshots) {
        for (const entry of Array.isArray(snap.meta.media) ? snap.meta.media : []) {
          if (Number(entry && entry.index) === index && entry.gifFile === file && entry.gifStatus === 'saved') {
            savedMeta = entry;
            break;
          }
        }
        if (savedMeta) break;
      }
      const info = files.get(file);
      existingGifs.set(index, {
        index,
        gifStatus: 'saved',
        gifFile: file,
        gifBytes: numberOrNull(info && info.bytes) ?? numberOrNull(savedMeta && savedMeta.gifBytes),
        gifWidth: numberOrNull(savedMeta && savedMeta.gifWidth),
        gifHeight: numberOrNull(savedMeta && savedMeta.gifHeight),
        gifFps: numberOrNull(savedMeta && savedMeta.gifFps),
        gifError: null,
      });
    }

    let existingAutoLike = null;
    for (const snap of snapshots) {
      if (snap.meta.autoLike && typeof snap.meta.autoLike === 'object') {
        existingAutoLike = snap.meta.autoLike;
        break;
      }
    }

    return {
      exists: true,
      files,
      snapshots,
      latest,
      metaFile,
      textFile,
      existingScreenshot,
      screenshotTarget,
      existingImages,
      existingMedia,
      existingGifs,
      existingAutoLike,
    };
  }

  function mergeArchiveEntries(kind, freshEntries, archive) {
    const freshMap = new Map();
    for (const entry of Array.isArray(freshEntries) ? freshEntries : []) {
      const index = Number(entry && entry.index);
      if (Number.isInteger(index)) freshMap.set(index, entry);
    }
    const savedMap = kind === 'images' ? archive.existingImages : archive.existingMedia;
    const previousMap = new Map();
    for (const snap of archive.snapshots) {
      const list = kind === 'images' ? snap.meta.images : snap.meta.media;
      for (const entry of Array.isArray(list) ? list : []) {
        const index = Number(entry && entry.index);
        if (!Number.isInteger(index) || previousMap.has(index)) continue;
        previousMap.set(index, entry);
      }
    }
    const indices = [...new Set([...freshMap.keys(), ...savedMap.keys(), ...previousMap.keys()])].sort((a, b) => a - b);
    const out = [];
    for (const index of indices) {
      const fresh = freshMap.get(index) || null;
      const saved = savedMap.get(index) || null;
      const previous = previousMap.get(index) || null;
      const previousMissing = Boolean(
        previous
        && previous.status === 'saved'
        && (!previous.file || !archive.files.has(previous.file)),
      );
      if (fresh && fresh.status === 'saved') {
        out.push(fresh);
      } else if (saved) {
                                                                              
                                                                              
        out.push({ ...saved });
      } else if (fresh) {
        if (previousMissing && (fresh.status === 'not_requested' || fresh.status === 'skipped' || !fresh.status)) {
          out.push({
            ...previous,
            status: 'failed',
            error: '已有文件不存在，本次未重新下载',
            file: null,
            bytes: null,
            savedFrom: null,
            transport: null,
          });
        } else {
          out.push(fresh);
        }
      } else {
        if (!previous) continue;
        if (previousMissing) {
          out.push({
            ...previous,
            status: 'failed',
            error: '已有文件不存在，本次未重新下载',
            file: null,
            bytes: null,
            savedFrom: null,
            transport: null,
          });
        } else {
          out.push({ ...previous });
        }
      }
    }
    if (kind === 'media') {
      for (const entry of out) {
        finalizeMergedGif(entry, freshMap.get(Number(entry.index)) || null, archive);
      }
    }
    return out;
  }

     
                                           
                                          
                                                                                 
                                                            
                                                                 
                                                                               
                                                         
     
  function finalizeMergedGif(entry, fresh, archive) {
    if (!entry || entry.type !== 'gif') return;
    const savedGif = (gif) => ({
      gifStatus: 'saved',
      gifFile: gif.gifFile,
      gifBytes: numberOrNull(gif.gifBytes),
      gifWidth: numberOrNull(gif.gifWidth),
      gifHeight: numberOrNull(gif.gifHeight),
      gifFps: numberOrNull(gif.gifFps),
      gifError: null,
    });
    const failedGif = (status, error) => ({
      gifStatus: status,
      gifFile: null,
      gifBytes: null,
      gifWidth: null,
      gifHeight: null,
      gifFps: null,
      gifError: error || null,
    });

    if (fresh && fresh.gifStatus === 'saved' && fresh.gifFile) {
      Object.assign(entry, savedGif(fresh));
      return;
    }
    const existing = archive && archive.existingGifs instanceof Map
      ? archive.existingGifs.get(Number(entry.index))
      : null;
    if (existing && existing.gifFile) {
      Object.assign(entry, savedGif(existing));
      return;
    }
    if (fresh && (fresh.gifStatus === 'failed' || fresh.gifStatus === 'skipped')) {
      Object.assign(entry, failedGif(fresh.gifStatus, fresh.gifError));
      return;
    }

    let stale = null;
    if (archive && Array.isArray(archive.snapshots)) {
      for (const snap of archive.snapshots) {
        for (const prior of Array.isArray(snap.meta.media) ? snap.meta.media : []) {
          if (Number(prior && prior.index) !== Number(entry.index)) continue;
          if (prior.type !== 'gif' || prior.gifStatus !== 'saved' || !prior.gifFile) continue;
          if (!archive.files || !archive.files.has(prior.gifFile)) {
            stale = prior;
            break;
          }
        }
        if (stale) break;
      }
    }
    if (stale) {
      Object.assign(entry, failedGif('failed', '原 GIF 文件不存在，本次未重新转码'));
    } else {
      Object.assign(entry, failedGif(
        fresh && fresh.gifStatus === 'skipped' ? 'skipped' : 'not_requested',
        fresh ? fresh.gifError : null,
      ));
    }
  }

     
                                                                           
           
                                                                               
                                                                                
                                                                           
                                                                                    
                                                                         
                                                                                  
     
  function mergeArchiveMeta(fresh, archive) {
    if (!archive || !archive.exists) return fresh;
    const merged = { ...fresh };
    if (!merged.autoLike && archive.existingAutoLike) {
      merged.autoLike = { ...archive.existingAutoLike };
    }
    if (!merged.screenshot) {
      if (archive.existingScreenshot) {
        merged.screenshot = JSON.parse(JSON.stringify(archive.existingScreenshot));
      } else {
        const priorShot = archive.latest && archive.latest.meta && archive.latest.meta.screenshot;
        if (priorShot && priorShot.status === 'saved') {
          merged.screenshot = { status: 'failed', error: '原截图文件不存在，本次未重新截图' };
        }
      }
    } else if (merged.screenshot.status !== 'saved' && archive.existingScreenshot) {
      merged.screenshot = JSON.parse(JSON.stringify(archive.existingScreenshot));
    }
    const images = mergeArchiveEntries('images', fresh.images, archive);
    if (images.length) merged.images = images;
    else delete merged.images;
    const media = mergeArchiveEntries('media', fresh.media, archive);
    if (media.length) merged.media = media;
    else delete merged.media;
    if (merged.imagesError && Array.isArray(merged.images) && merged.images.every((entry) => entry.status === 'saved')) {
      delete merged.imagesError;
    }
    if (merged.mediaError && Array.isArray(merged.media) && merged.media.every((entry) => entry.status === 'saved')) {
      delete merged.mediaError;
    }
    if (merged.hlsError && Array.isArray(merged.media) && merged.media.every((entry) => entry.status === 'saved')) {
      delete merged.hlsError;
    }
    if (merged.gifError && Array.isArray(merged.media)
      && merged.media.filter((entry) => entry && entry.type === 'gif').every((entry) => entry.gifStatus === 'saved')) {
      delete merged.gifError;
    }
    return merged;
  }

                                                                          
                                                                           
                                                                          

  function buildMeta(scraped, action, extra) {
    const info = extra || {};
    const text = scraped.text && typeof scraped.text === 'object'
      ? scraped.text
      : { original: String(scraped.text || ''), translated: null };
    const meta = {
      generator: 'X 帖子收藏助手',
      version: VERSION,
      action,
      capturedAt: new Date().toISOString(),
      tweet: {
        id: scraped.id,
        url: scraped.tweetUrl,
        author: {
          id: scraped.authorId || null,
          name: scraped.displayName || null,
          handle: scraped.handle || null,
          url: scraped.handle ? `https://x.com/${scraped.handle}` : null,
        },
        postedAt: scraped.postedAt || null,
        postedAtText: scraped.postedAtText || null,
        postedAtRaw: scraped.postedAtRaw || null,
        postedAtSource: scraped.postedAtSource || null,
        text: {
          original: text.original || '',
          translated: text.translated || null,
          originalLanguage: text.originalLanguage || null,
          translatedLanguage: text.translatedLanguage || null,
          translationSource: text.translationSource || null,
          displayed: text.displayed || 'original',
          originalSource: text.originalSource || 'none',
        },
      },
      pageUrl: scraped.pageUrl,
    };
    if (info.autoLike) meta.autoLike = info.autoLike;

    if (info.screenshot) {
      const shot = info.screenshot;
      meta.screenshot = {
        status: 'saved',
        file: shot.file,
        width: shot.width,
        height: shot.height,
        scale: shot.scale,
        bytes: shot.bytes,
      };
      if (Number.isInteger(shot.tiles)) meta.screenshot.tiles = shot.tiles;
      if (shot.viewport && Number.isFinite(shot.viewport.width) && Number.isFinite(shot.viewport.height)) {
        meta.screenshot.viewport = { width: shot.viewport.width, height: shot.viewport.height };
      }
      if (Array.isArray(shot.slices)) {
        meta.screenshot.slices = shot.slices.map((slice) => ({ top: slice.top, bottom: slice.bottom }));
      }
      if (Number.isFinite(shot.tileOverlap)) meta.screenshot.tileOverlap = shot.tileOverlap;
      if (Number.isInteger(shot.hiddenOverlays)) meta.screenshot.hiddenOverlays = shot.hiddenOverlays;
      if (typeof shot.source === 'string') meta.screenshot.source = shot.source;
      if (shot.source === 'helper') {
        meta.screenshot.helper = {
          loggedIn: typeof shot.loggedIn === 'boolean' ? shot.loggedIn : null,
          liked: typeof shot.liked === 'boolean' ? shot.liked : null,
          galleryExpanded: Number.isFinite(shot.galleryExpanded) ? shot.galleryExpanded : null,
          displayState: shot.displayState && typeof shot.displayState === 'object' ? shot.displayState : null,
          capturedPageUrl: typeof shot.pageUrl === 'string' ? shot.pageUrl : null,
          warnings: Array.isArray(shot.warnings) ? shot.warnings.slice(0, 20) : [],
        };
      }
    }
    if (info.screenshotError) {
      meta.screenshot = { status: 'failed', error: info.screenshotError };
    }
    if (Array.isArray(info.imageResults)) {
      const byIndex = new Map(info.imageResults.map((r) => [r.index, r]));
      meta.images = scraped.images.map((image) => {
        const result = byIndex.get(image.index) || {};
        return {
          index: image.index,
          status: result.ok ? 'saved' : 'failed',
          file: result.ok ? result.file : null,
          bytes: result.ok ? result.bytes : null,
          savedFrom: result.ok ? result.source : null,
          error: result.ok ? null : (result.error || '未处理'),
          originalUrl: image.originalUrl,
          largeUrl: image.largeUrl,
          alt: image.alt || null,
        };
      });
    }
    if (info.imagesError) meta.imagesError = info.imagesError;
    if (Array.isArray(scraped.media) && scraped.media.length) {
      const mediaResults = Array.isArray(info.mediaResults) ? info.mediaResults : null;
      const mp4ByIndex = new Map((mediaResults || []).map((r) => [r.index, r]));
      const hlsResults = Array.isArray(info.hlsResults) ? info.hlsResults : null;
      const hlsByIndex = new Map((hlsResults || []).map((r) => [r.index, r]));
      const mp4Attempted = Boolean(mediaResults || info.mediaError);
      const hlsAttempted = Boolean(hlsResults || info.hlsError);
      const gifResults = Array.isArray(info.gifResults) ? info.gifResults : null;
      const gifByIndex = new Map((gifResults || []).map((r) => [r.index, r]));
      const gifAttempted = Boolean(gifResults || info.gifError || info.gifSkipReason);
      const archive = info.archive && info.archive.exists ? info.archive : null;
      meta.media = scraped.media.map((item) => {
        const hlsVariants = Array.isArray(item.hlsVariants)
          ? item.hlsVariants.map((variant) => ({ url: variant.url, bitrate: variant.bitrate }))
          : [];
        const isHlsPath = !(Array.isArray(item.variants) && item.variants.length > 0) && hlsVariants.length > 0;
        const result = (isHlsPath ? hlsByIndex : mp4ByIndex).get(item.index) || null;
        let status = 'not_requested';
        let error = null;
        if (!item.downloadable) {
          status = 'skipped';
          error = item.reason === 'hls_unavailable'
            ? 'X 只提供 HLS，但播放列表地址无效或不可用'
            : item.reason === 'url_unavailable'
              ? '未从页面数据中获取到可下载的 MP4 或 HLS 地址'
              : '未找到可下载的最高码率 MP4 或 HLS 播放列表';
        } else if (result && result.ok) {
          status = 'saved';
        } else if (result) {
          status = 'failed';
          error = result.error || (isHlsPath ? 'HLS 下载/合并失败' : '视频/GIF 下载失败');
        } else if (isHlsPath) {
          if (info.hlsError) {
            status = 'failed';
            error = info.hlsError;
          } else if (info.hlsSkipReason) {
            status = 'skipped';
            error = info.hlsSkipReason;
          } else if (info.mediaSkipReason) {
            status = 'skipped';
            error = info.mediaSkipReason;
          } else if (hlsAttempted) {
            status = 'failed';
            error = 'Helper 未返回该项 HLS 结果';
          }
        } else if (info.mediaError) {
          status = 'failed';
          error = info.mediaError;
        } else if (info.mediaSkipReason) {
          status = 'skipped';
          error = info.mediaSkipReason;
        } else if (mp4Attempted) {
          status = 'failed';
          error = 'Helper 未返回该项结果';
        }
        const resultOk = Boolean(result && result.ok);
        const resultBitrate = resultOk ? Number(result.bitrate) : Number.NaN;
        const savedBitrate = Number.isFinite(resultBitrate) && resultBitrate > 0 ? resultBitrate : null;
        const savedVariant = !isHlsPath && savedBitrate !== null && Array.isArray(item.variants)
          ? item.variants.find((variant) => Number(variant.bitrate) === savedBitrate)
          : null;
        const resultWidth = resultOk ? Number(result.width) : Number.NaN;
        const resultHeight = resultOk ? Number(result.height) : Number.NaN;
        const resultHasDimensions = Number.isFinite(resultWidth) && resultWidth > 0
          && Number.isFinite(resultHeight) && resultHeight > 0;
        const entry = {
          index: item.index,
          type: item.type,
          status,
          file: resultOk ? result.file : null,
          bytes: resultOk ? result.bytes : null,
          savedFrom: resultOk ? (result.source || (isHlsPath ? 'hls' : 'mp4')) : null,
          bitrate: savedBitrate !== null ? savedBitrate : (item.bitrate ?? null),
          width: resultHasDimensions ? Math.round(resultWidth) : (item.width ?? null),
          height: resultHasDimensions ? Math.round(resultHeight) : (item.height ?? null),
          durationMs: item.durationMs ?? null,
          transport: resultOk ? (result.transport || null) : null,
          sourceUrl: resultOk && typeof result.sourceUrl === 'string' && result.sourceUrl
            ? result.sourceUrl
            : (savedVariant ? savedVariant.url : (item.sourceUrl || (hlsVariants[0] && hlsVariants[0].url) || null)),
          audioSourceUrl: resultOk && typeof result.audioSourceUrl === 'string' && result.audioSourceUrl
            ? result.audioSourceUrl
            : null,
          variants: Array.isArray(item.variants)
            ? item.variants.map((variant) => ({ url: variant.url, bitrate: variant.bitrate }))
            : [],
          hlsVariants,
          hasHls: item.hasHls === true || hlsVariants.length > 0,
          error,
        };
        if (item.type === 'gif') {
          const gifResult = gifByIndex.get(item.index) || null;
          const existingGif = archive && archive.existingGifs instanceof Map
            ? archive.existingGifs.get(item.index)
            : null;
          let gifStatus = 'not_requested';
          let gifError = null;
          let gifFile = null;
          let gifBytes = null;
          let gifWidth = null;
          let gifHeight = null;
          let gifFps = null;
          if (gifResult && gifResult.ok && gifResult.file) {
            gifStatus = 'saved';
            gifFile = gifResult.file;
            gifBytes = numberOrNull(gifResult.bytes);
            gifWidth = numberOrNull(gifResult.width);
            gifHeight = numberOrNull(gifResult.height);
            gifFps = numberOrNull(gifResult.fps);
          } else if (existingGif && existingGif.gifFile) {
            gifStatus = 'saved';
            gifFile = existingGif.gifFile;
            gifBytes = numberOrNull(existingGif.gifBytes);
            gifWidth = numberOrNull(existingGif.gifWidth);
            gifHeight = numberOrNull(existingGif.gifHeight);
            gifFps = numberOrNull(existingGif.gifFps);
          } else if (gifResult) {
            gifStatus = 'failed';
            gifError = gifResult.error || 'GIF 转码失败';
          } else if (info.gifError) {
            gifStatus = 'failed';
            gifError = info.gifError;
          } else if (info.gifSkipReason) {
            gifStatus = 'skipped';
            gifError = info.gifSkipReason;
          } else if (gifAttempted) {
            gifStatus = 'failed';
            gifError = 'Helper 未返回该项 GIF 结果';
          }
          Object.assign(entry, { gifStatus, gifFile, gifBytes, gifWidth, gifHeight, gifFps, gifError });
        }
        return entry;
      });
    }
    if (info.mediaError) meta.mediaError = info.mediaError;
    if (info.hlsError) meta.hlsError = info.hlsError;
    if (info.gifError) meta.gifError = info.gifError;
    return meta;
  }

  async function touchAuthor(scraped, folderInfo, useHelper = false, archiveInfo = null) {
    try {
      const archiveOnly = Boolean(archiveInfo && archiveInfo.archiveOnly === true && archiveInfo.archiveHref);
      const result = await sendBackground({
        type: useHelper ? 'XPC_HELPER_TOUCH_AUTHOR' : 'XPC_TOUCH_AUTHOR',
        base: folderInfo.base,
        dir: folderInfo.authorDir,
        legacy: !!folderInfo.legacy,
        authorId: folderInfo.authorId || null,
        handle: scraped.handle || null,
        name: scraped.displayName || null,
        postId: scraped.id || null,
        postUrl: scraped.tweetUrl || null,
        capturedAt: new Date().toISOString(),
        archiveOnly,
        archiveHref: archiveOnly ? String(archiveInfo.archiveHref) : null,
      }, 30000, '更新作者索引超时。');
      if (!result.ok) return { error: result.error || '更新作者索引失败' };
      if (Array.isArray(result.errors) && result.errors.length) return { error: result.errors.join('；') };
      return { error: null };
    } catch (err) {
      return { error: (err && err.message) || String(err) };
    }
  }

  function findArticleByTweetId(id) {
    if (!id) return null;
    for (const candidate of document.querySelectorAll('article')) {
      if (candidate.parentElement && candidate.parentElement.closest('article')) continue;
      const target = resolveTweetTarget(candidate);
      if (!target) continue;
      const links = [...target.querySelectorAll('a[href*="/status/"]')].filter((a) => isOwn(a, target));
      if (links.some((a) => {
        const info = parseStatusHref(a.getAttribute('href') || '');
        return info && info.id === String(id);
      })) return target;
    }
    return null;
  }

  async function saveImages(scraped, folder, useHelper = false, imagesOverride = null) {
    const images = Array.isArray(imagesOverride) ? imagesOverride : scraped.images;
    return sendBackground({
      type: useHelper ? 'XPC_HELPER_SAVE_IMAGES' : 'XPC_SAVE_IMAGES',
      folder,
      original: settings.original !== false,
      images: images.map((image) => ({
        index: image.index,
        originalUrl: image.originalUrl,
        largeUrl: image.largeUrl,
      })),
    }, 240000, '图片下载超时，请稍后重试。');
  }

  async function saveMedia(scraped, folder, mediaOverride = null) {
    const source = Array.isArray(mediaOverride) ? mediaOverride : (Array.isArray(scraped.media) ? scraped.media : []);
    const media = source
      .filter((item) => item.downloadable && Array.isArray(item.variants) && item.variants.length);
    return sendBackground({
      type: 'XPC_HELPER_SAVE_MEDIA',
      folder,
      media: media.map((item) => ({
        index: item.index,
        type: item.type,
        variants: item.variants.slice(0, 12).map((variant) => ({ url: variant.url, bitrate: variant.bitrate })),
        width: item.width,
        height: item.height,
        durationMs: item.durationMs,
      })),
    }, 300000, '视频/GIF 下载超时，请稍后重试。');
  }

  async function saveHlsMedia(scraped, folder, mediaOverride = null) {
    const source = Array.isArray(mediaOverride) ? mediaOverride : (Array.isArray(scraped.media) ? scraped.media : []);
    const items = source.filter((item) => item.downloadable
      && !(Array.isArray(item.variants) && item.variants.length > 0)
      && Array.isArray(item.hlsVariants) && item.hlsVariants.length > 0);
    return sendBackground({
      type: 'XPC_HELPER_SAVE_HLS',
      folder,
      items: items.map((item) => ({
        index: item.index,
        type: item.type,
        hlsVariants: item.hlsVariants.slice(0, MAX_HLS_VARIANTS).map((variant) => ({
          url: variant.url,
          bitrate: variant.bitrate,
        })),
        width: item.width,
        height: item.height,
        durationMs: item.durationMs,
      })),
    }, 690000, 'HLS 下载/合并超时，请稍后重试。');
  }

  async function convertGifs(folder, items) {
    return sendBackground({
      type: 'XPC_HELPER_CONVERT_GIF',
      folder,
      items: items.map((item) => ({ index: item.index, sourceFile: item.sourceFile })),
    }, 360000, 'GIF 转码超时，请稍后重试。');
  }

  async function packZip(folder, mode) {
    return sendBackground({
      type: 'XPC_HELPER_ZIP',
      folder,
      mode,
    }, 690000, 'ZIP 打包/校验超时，请稍后重试。');
  }

                                                                           
                                                                       
                                                                   
  function archiveHrefForPost(folderInfo, zipFile) {
    if (!folderInfo || !zipFile) return null;
    const base = folderInfo.base || '';
    const folder = folderInfo.folder || '';
    if (!base || !folder.startsWith(base + '/')) return null;
    const rel = folder.slice(base.length + 1);
    const slash = rel.lastIndexOf('/');
    return `${slash >= 0 ? rel.slice(0, slash + 1) : ''}${zipFile}`;
  }

                                                                       
                                                                           
                                                                         
                                                                    
  function zipReadinessIssue({ screenshotAvailable, screenshotError, imagesError, imgNewFailed, mediaIssue, gifIssue, metaError }) {
    const problems = [];
    if (!screenshotAvailable) problems.push(screenshotError ? `截图：${screenshotError}` : '截图未完成');
    else if (screenshotError) problems.push(`截图：${screenshotError}`);
    if (imagesError) problems.push(`原图：${imagesError}`);
    else if (imgNewFailed > 0) problems.push(`原图有 ${imgNewFailed} 张未保存`);
    if (mediaIssue) problems.push(mediaIssue);
    if (gifIssue) problems.push(gifIssue);
    if (metaError) problems.push(`文案/元数据：${metaError}`);
    return problems.length ? problems.join('；') : '';
  }

  async function saveMeta(scraped, action, folder, extra, useHelper = false) {
    if (!settings.meta) return { file: null, textFile: null, error: null };
    try {
      const info = extra || {};
      const archive = info.archive && info.archive.exists ? info.archive : null;
      const fresh = buildMeta(scraped, action, info);
      const meta = archive ? mergeArchiveMeta(fresh, archive) : fresh;
      const result = await sendBackground({
        type: useHelper ? 'XPC_HELPER_SAVE_META' : 'XPC_SAVE_META',
        folder,
        includeText: true,
        meta,
        metaFile: archive ? archive.metaFile : undefined,
        textFile: archive ? archive.textFile : undefined,
        overwrite: archive ? true : undefined,
      }, 30000, '保存文案超时。');
      if (!result.ok) return { file: null, textFile: null, error: result.error || '保存元数据失败' };
      return { file: result.json || null, textFile: result.text || null, error: null };
    } catch (err) {
      return { file: null, textFile: null, error: err.message || String(err) };
    }
  }

  function describeImages(results) {
    const saved = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    return { saved, failed };
  }

  const activePosts = new Set();

  async function handleAction(article, action) {
    const state = articleState.get(article);
    if (!state || state.busy) return;
    await ready;
    hideTooltip();

    let scraped;
    try {
      scraped = scrape(article);
    } catch (err) {
      createToast({ kind: 'error', title: '读取帖子失败', detail: err.message || String(err), timeout: 8000 });
      return;
    }

    if (action === 'images' && scraped.images.length === 0) {
      createToast({
        kind: 'info',
        title: '本帖没有可下载的图片',
        detail: (Array.isArray(scraped.media) && scraped.media.length)
          ? '视频/GIF 不在「存图」里；请先在弹窗开启「保存视频/GIF」（仅 HLS 时还需「HLS 合并」），再点「一键收藏」（需 Helper）。'
          : '目前只支持帖子中的照片；视频与 GIF 需要先在弹窗开启「保存视频/GIF」（仅 HLS 时还需「HLS 合并」），再点「一键收藏」（需 Helper）。',
        timeout: 3800,
      });
      return;
    }

                                                                             
                                                                                
                                                                         
    const activeKey = scraped.id ? String(scraped.id) : null;
    if (activeKey && activePosts.has(activeKey)) return;
    if (activeKey) activePosts.add(activeKey);

    const clicked = state.buttons[action];
    state.busy = true;
    state.actions.classList.add('xpc-working');
    state.actions.setAttribute('aria-busy', 'true');
    clicked.classList.add('xpc-busy');

    let useHelper = false;
    let helperFallbackNote = '';
    if (settings.helperEnabled) {
      let helperStatus = null;
      try {
        helperStatus = await sendBackground({ type: 'XPC_HELPER_PING' }, 3500, '本地 Helper 连接超时');
      } catch {                                           }
      if (helperStatus && helperStatus.ok) {
        useHelper = true;
        helperFallbackNote = ' · 本地 Helper';
      } else {
        helperFallbackNote = ' · Helper 未连接，已回退旧版';
        if (helperStatus && helperStatus.error) console.warn('[x-post-capture] helper unavailable:', helperStatus.error);
      }
    }

    const folderInfo = getFolderInfo(scraped);
    const folder = folderInfo.folder;
    let toast = null;
    let archive = null;
    let archiveNote = '';

                                                                            
                                                                         
                                                            
    if (useHelper) {
      try {
        const inspected = await inspectArchive(folder, scraped.id);
        if (inspected && inspected.ok) {
          archive = buildArchiveState(inspected, scraped);
        } else {
          archiveNote = inspected && inspected.status === 404
            ? ' · Helper 版本过旧，已按旧方式保存'
            : ` · 检查已有收藏失败（${(inspected && inspected.error) || '未知原因'}），已按旧方式保存`;
        }
      } catch (err) {
        archiveNote = ` · 检查已有收藏失败（${(err && err.message) || String(err)}），已按旧方式保存`;
      }
    }

    try {
      if (action === 'images') {
        const existingImages = archive ? archive.existingImages : new Map();
        const pendingImages = scraped.images.filter((image) => !existingImages.has(image.index));
        const existingCount = scraped.images.length - pendingImages.length;
        if (archive && archive.exists && pendingImages.length === 0) {
          createToast({
            kind: 'info',
            title: `图片已存在（${existingCount} 张）`,
            detail: `${folder}/ · 未重复下载，未生成新文件${helperFallbackNote}${archiveNote}`,
            timeout: 5500,
          });
          return;
        }
        toast = createToast({
          kind: 'progress',
          title: `正在下载 ${pendingImages.length} 张${settings.original ? '原图' : '大图'}…`,
          detail: useHelper ? '本地 Helper 正在后台保存原图，当前页面保持不动…' : '请稍候，不要关闭本页。',
        });
        const result = await saveImages(scraped, folder, useHelper, pendingImages);
        if (!result.ok) throw new Error(result.error || '图片下载失败');
        const results = Array.isArray(result.images) ? result.images : [];
        const { saved, failed } = describeImages(results);
        const meta = await saveMeta(scraped, 'images', folder, { imageResults: results, archive }, useHelper);
        const metaNote = meta.file ? ` · ${meta.file}${meta.textFile ? ' + ' + meta.textFile : ''}` : '';
        const metaErrorNote = meta.error ? `（文案保存失败：${meta.error}）` : '';
        const existingNote = existingCount > 0 ? ` · 另有 ${existingCount} 张已存在（跳过）` : '';
        let authorNote = '';
        if (saved.length > 0 || meta.file) {
          const touch = await touchAuthor(scraped, folderInfo, useHelper);
          if (touch.error) authorNote = `（作者索引更新失败：${touch.error}）`;
        }

        if (!saved.length) {
          toast.set({
            kind: 'error',
            title: '图片下载失败',
            detail: `${(failed[0] && failed[0].error) || '请稍后重试。'}${existingNote}${authorNote}${helperFallbackNote}${archiveNote}`,
            timeout: 9000,
          });
        } else if (failed.length) {
          toast.set({
            kind: 'info',
            title: `已保存 ${saved.length} 张，${failed.length} 张失败`,
            detail: `${folder}/ · ${failed[0] && failed[0].error ? failed[0].error : '部分图片未能下载'}${existingNote}${metaErrorNote}${authorNote}${helperFallbackNote}${archiveNote}`,
            timeout: 9000,
          });
        } else {
          toast.set({
            kind: 'success',
            title: `已保存 ${saved.length} 张${settings.original ? '原图' : '大图'}${existingCount > 0 ? `，另有 ${existingCount} 张已存在` : ''}`,
            detail: `${folder}/${metaNote}${metaErrorNote}${authorNote}${helperFallbackNote}${archiveNote}`,
            timeout: 6000,
          });
        }
        return;
      }

                                           
      const hasArchive = Boolean(archive && archive.exists);
      const existingImages = archive ? archive.existingImages : new Map();
      const existingMedia = archive ? archive.existingMedia : new Map();
      const existingGifs = archive && archive.existingGifs instanceof Map ? archive.existingGifs : new Map();
      const existingScreenshot = archive ? archive.existingScreenshot : null;
      const pendingImages = scraped.images.filter((image) => !existingImages.has(image.index));
      const existingImagesCount = scraped.images.length - pendingImages.length;
      const media = Array.isArray(scraped.media) ? scraped.media : [];
      const pendingDownloadable = media.filter((item) => item.downloadable && !existingMedia.has(item.index));
      const pendingMp4 = pendingDownloadable.filter((item) => Array.isArray(item.variants) && item.variants.length > 0);
      const pendingHlsOnly = pendingDownloadable.filter((item) => !(Array.isArray(item.variants) && item.variants.length > 0)
        && Array.isArray(item.hlsVariants) && item.hlsVariants.length > 0);
      const pendingHls = settings.hlsMerge ? pendingHlsOnly : [];
      const pendingMedia = [...pendingMp4, ...pendingHls];
      const pendingUnavailableMedia = media.filter((item) => !item.downloadable && !existingMedia.has(item.index));
      const existingMediaCount = media.filter((item) => existingMedia.has(item.index)).length;

      toast = createToast({
        kind: 'progress',
        title: action === 'all' ? '正在收藏本帖…' : (hasArchive ? '正在重新截图并更新收藏…' : '正在截图本帖…'),
        detail: '正在准备图片与版面…',
      });

      let autoLike = null;
      if (action === 'all') {
                                                                                
                                                       
        toast.set({ kind: 'progress', title: '正在收藏本帖…', detail: '正在检查本帖的爱心状态…' });
        try {
          autoLike = await ensureLiked(article);
        } catch (err) {
          autoLike = {
            status: 'failed',
            wasLiked: null,
            attempted: false,
            at: new Date().toISOString(),
            error: (err && err.message) || String(err),
          };
        }
        if (autoLike.status === 'liked') await sleep(350);
      }

      let targetArticle = article;
      if (!targetArticle.isConnected) {
        const replacement = findArticleByTweetId(scraped.id);
        if (replacement) targetArticle = replacement;
      }

      let screenshot = null;
      let screenshotError = null;
                                                                          
                                                                          
                                                                        
      const reuseScreenshot = action === 'all' && hasArchive && Boolean(existingScreenshot);
      const shouldCaptureScreenshot = action === 'screenshot' || (action === 'all' && !reuseScreenshot);
      if (shouldCaptureScreenshot) {
        const overwrite = hasArchive;
        const fileName = hasArchive ? archive.screenshotTarget : 'post.png';
        try {
          if (useHelper) {
                                                                                 
                                                      
            screenshot = await helperCapturePost(scraped, folder, toast, autoLike, { fileName, overwrite });
          } else {
                                                                                
                                                            
            screenshot = await enqueueCapture(() => capturePost(targetArticle, folder, toast));
          }
        } catch (err) {
          screenshotError = (err && err.message) || String(err);
        }
        if (action === 'screenshot' && hasArchive && !screenshot) {
          toast.set({
            kind: 'error',
            title: '截图失败，原收藏未改动',
            detail: screenshotError || '请稍后重试。',
            timeout: 10000,
          });
          return;
        }
      }
      const reusedScreenshot = Boolean(existingScreenshot && !screenshot);
      const screenshotAvailable = Boolean(screenshot || existingScreenshot);
      const shotFile = screenshot ? screenshot.file : (existingScreenshot ? existingScreenshot.file : null);

      let imageResults = null;
      let imagesError = null;
      if (action === 'all' && pendingImages.length) {
        toast.set({
          kind: 'progress',
          title: `正在补全 ${pendingImages.length} 张原图…`,
          detail: `截图${reusedScreenshot ? '已存在，复用' : (screenshot ? '已完成' : '未完成')} · ${existingImagesCount > 0 ? `已有 ${existingImagesCount} 张，跳过` : '下载最高画质原图'}`,
        });
        try {
          const result = await saveImages(scraped, folder, useHelper, pendingImages);
          if (!result.ok) throw new Error(result.error || '图片下载失败');
          imageResults = Array.isArray(result.images) ? result.images : [];
        } catch (err) {
          imagesError = (err && err.message) || String(err);
        }
      }

                                                                               
                                                                             
                                                                              
                                                
      let mp4Results = null;
      let hlsResults = null;
      let mediaError = null;
      let hlsError = null;
      let mediaSkipReason = null;
      let hlsSkipReason = null;
      if (action === 'all' && media.length && settings.saveMedia) {
        if (!settings.hlsMerge && pendingHlsOnly.length) {
          hlsSkipReason = '仅提供 HLS，未开启 HLS 合并（弹窗可开启）';
        }
        if (!useHelper) {
          if (pendingMedia.length || pendingUnavailableMedia.length) {
            mediaSkipReason = '本地 Helper 未连接，视频/GIF 只能由 Helper 保存';
          }
        } else if (!pendingMedia.length) {
          if (pendingUnavailableMedia.length) {
            mediaSkipReason = pendingUnavailableMedia.some((item) => item.reason === 'hls_unavailable')
              ? 'X 只提供 HLS，但播放列表地址无效或不可用'
              : pendingUnavailableMedia.some((item) => item.reason === 'url_unavailable')
                ? '未从页面数据中获取到可下载的 MP4 或 HLS 地址'
                : '未找到可下载的最高码率 MP4 或 HLS 播放列表';
          }
        } else {
          if (pendingMp4.length) {
            toast.set({
              kind: 'progress',
              title: `正在补全 ${pendingMp4.length} 个视频/GIF…`,
              detail: `${existingMediaCount > 0 ? `已有 ${existingMediaCount} 个，跳过；` : ''}最高码率 MP4；文件较大时请耐心等待，Helper 会在后台流式写入…`,
            });
            try {
              const result = await saveMedia(scraped, folder, pendingMp4);
              if (!result.ok) throw new Error(result.error || '视频/GIF 下载失败');
              mp4Results = Array.isArray(result.media) ? result.media : [];
            } catch (err) {
              mediaError = (err && err.message) || String(err);
            }
          }
          if (pendingHls.length) {
            toast.set({
              kind: 'progress',
              title: `正在下载并合并 ${pendingHls.length} 个 HLS 视频…`,
              detail: '浏览器下载播放列表/分片，ffmpeg 合并为 MP4（含独立音轨）；可能较慢，期间其他 Helper 作业需要等待…',
            });
            try {
              const result = await saveHlsMedia(scraped, folder, pendingHls);
              if (!result.ok) throw new Error(result.error || 'HLS 下载/合并失败');
              hlsResults = Array.isArray(result.hls) ? result.hls : [];
            } catch (err) {
              hlsError = (err && err.message) || String(err);
            }
          }
        }
      }
      const mediaResults = (mp4Results || hlsResults)
        ? [...(mp4Results || []), ...(hlsResults || [])]
        : null;

                                                                                  
                                                                             
                                                                             
                                                                                
                                                                              
                                               
      let gifResults = null;
      let gifError = null;
      let gifSkipReason = null;
      const gifMedia = media.filter((item) => item && item.type === 'gif');
      const gifExpected = gifMedia.filter((item) => !existingGifs.has(item.index));
      if (action === 'all' && settings.saveMedia && settings.gifConvert && gifMedia.length) {
        if (!useHelper) {
          gifSkipReason = '本地 Helper 未连接，GIF 转码只能由 Helper 完成';
        } else {
          const resultByIndex = new Map((mediaResults || []).map((result) => [result.index, result]));
          const plannedFailures = [];
          const convertItems = [];
          for (const item of gifMedia) {
            if (existingGifs.has(item.index)) continue;
            const existing = existingMedia.get(item.index);
            const freshResult = resultByIndex.get(item.index);
            let sourceFile = null;
            if (freshResult && freshResult.ok && freshResult.file) sourceFile = freshResult.file;
            else if (existing && existing.file && archive && archive.files.has(existing.file)) sourceFile = existing.file;
            if (!sourceFile) {
              plannedFailures.push({ ok: false, index: item.index, error: 'MP4 未保存，无法转码为 GIF' });
              continue;
            }
            convertItems.push({ index: item.index, sourceFile });
          }
          let converted = [];
          if (convertItems.length) {
            toast.set({
              kind: 'progress',
              title: `正在转码 ${convertItems.length} 个 GIF…`,
              detail: `保留原始 MP4，另生成 .gif；GIF 转码可能较慢，期间其他 Helper 作业需要等待…`,
            });
            try {
              const result = await convertGifs(folder, convertItems);
              if (!result.ok) throw new Error(result.error || 'GIF 转码失败');
              converted = Array.isArray(result.gifs) ? result.gifs : [];
            } catch (err) {
              gifError = (err && err.message) || String(err);
            }
          }
          gifResults = [...converted, ...plannedFailures];
        }
      }

      const meta = await saveMeta(scraped, action, folder, {
        screenshot,
        screenshotError,
        imageResults,
        imagesError,
        mediaResults: mp4Results,
        hlsResults,
        mediaError,
        hlsError,
        mediaSkipReason,
        hlsSkipReason,
        gifResults,
        gifError,
        gifSkipReason,
        autoLike,
        archive,
      }, useHelper);
      const metaNote = meta.file ? ` · ${meta.file}${meta.textFile ? ' + ' + meta.textFile : ''}` : '';
      const metaErrorNote = meta.error ? `（文案保存失败：${meta.error}）` : '';
      const imgNewSaved = imageResults ? imageResults.filter((r) => r.ok).length : 0;
      const imgNewFailed = imageResults ? imageResults.filter((r) => !r.ok).length : 0;
      const mediaNewSaved = mediaResults ? mediaResults.filter((r) => r.ok).length : 0;
      const mediaNewFailed = mediaResults ? mediaResults.filter((r) => !r.ok).length : 0;
      const mediaFirstError = mediaResults ? (mediaResults.find((r) => !r.ok) || {}).error : null;
      const hlsNewSaved = hlsResults ? hlsResults.filter((r) => r.ok).length : 0;
      const gifNewSaved = gifResults ? gifResults.filter((r) => r.ok).length : 0;
      const gifNewFailed = gifResults ? gifResults.filter((r) => !r.ok).length : 0;
      const gifFirstError = gifResults ? (gifResults.find((r) => !r.ok) || {}).error : null;
      let mediaIssue = '';
      if (settings.saveMedia) {
        const jobErrors = [];
        if (mediaError) jobErrors.push(`MP4：${mediaError}`);
        if (hlsError) jobErrors.push(`HLS：${hlsError}`);
        if (jobErrors.length) mediaIssue = `视频/GIF 保存失败：${jobErrors.join('；')}`;
        else if (mediaNewFailed > 0) {
          mediaIssue = `视频/GIF ${mediaNewSaved}/${mediaResults ? mediaResults.length : 0} 个已保存；${mediaFirstError || '部分视频/GIF 未能保存'}`;
        } else if (mediaSkipReason) {
          mediaIssue = `视频/GIF 未保存：${mediaSkipReason}${hlsSkipReason ? `；${hlsSkipReason}` : ''}`;
        } else if (hlsSkipReason) {
          mediaIssue = `视频/GIF 未保存：${hlsSkipReason}${pendingUnavailableMedia.length > 0 ? `；另有 ${pendingUnavailableMedia.length} 个视频/GIF 没有可用的 MP4 或 HLS，未保存` : ''}`;
        } else if (mediaResults && mediaResults.length < pendingMedia.length) {
          mediaIssue = '视频/GIF 保存结果不完整';
        } else if (mediaResults && pendingUnavailableMedia.length > 0) {
          mediaIssue = `另有 ${pendingUnavailableMedia.length} 个视频/GIF 没有可用的 MP4 或 HLS，未保存`;
        }
      }
      let gifIssue = '';
      if (settings.saveMedia && settings.gifConvert && gifMedia.length) {
        if (gifError) gifIssue = `GIF 转码失败：${gifError}`;
        else if (gifNewFailed > 0) {
          gifIssue = `GIF ${gifNewSaved}/${gifNewSaved + gifNewFailed} 个已生成；${gifFirstError || '部分 GIF 未能生成'}`;
        } else if (gifSkipReason) gifIssue = `GIF 未转码：${gifSkipReason}`;
        else if (gifResults && gifResults.length < gifExpected.length) gifIssue = 'GIF 转码结果不完整';
      }
      const gifIssueNote = gifIssue ? ` · ${gifIssue}` : '';
      const hlsNote = hlsNewSaved > 0 ? ` · ${hlsNewSaved} 个视频由 HLS 合并` : '';
      const mediaOffNote = (!settings.saveMedia && (pendingDownloadable.length > 0 || pendingUnavailableMedia.length > 0))
        ? ' · 视频/GIF 未开启（弹窗可开启）'
        : '';
      const imgSaved = existingImagesCount + imgNewSaved;
      const mediaSaved = existingMediaCount + mediaNewSaved;
      const newFileCount = (screenshot ? 1 : 0) + imgNewSaved + mediaNewSaved + gifNewSaved;
      const reuseBits = [];
      if (reusedScreenshot) reuseBits.push('截图');
      if (existingImagesCount > 0) reuseBits.push(`${existingImagesCount} 张原图`);
      if (existingMediaCount > 0) reuseBits.push(`${existingMediaCount} 个视频/GIF`);
      const reuseNote = reuseBits.length ? ` · 已复用：${reuseBits.join('、')}` : '';

                                                                                
                                                                              
                                                                    
                                      
      const zipIncomplete = zipReadinessIssue({
        screenshotAvailable,
        screenshotError,
        imagesError,
        imgNewFailed,
        mediaIssue,
        gifIssue,
        metaError: meta.error,
      });
      let zipResult = null;
      let zipError = null;
      if (action === 'all' && settings.outputMode !== 'files') {
        const zipMode = settings.outputMode === 'zip-only' ? 'only' : 'copy';
        if (!useHelper) {
          zipError = 'ZIP 未生成：本地 Helper 未连接；原文件已保留';
        } else if (zipIncomplete) {
          zipError = `ZIP 未生成：一键收藏未完整完成（${zipIncomplete}）；原文件已保留`;
        } else {
          toast.set({
            kind: 'progress',
            title: zipMode === 'only' ? '正在生成 ZIP 并清理原文件…' : '正在生成 ZIP…',
            detail: 'Helper 正在写入并校验 ZIP（大视频可能需要一些时间）…',
          });
          try {
            const zip = await packZip(folder, zipMode);
            if (!zip.ok) throw new Error(zip.error || 'ZIP 生成失败');
            zipResult = zip;
          } catch (err) {
            const raw = (err && err.message) || String(err);
            zipError = /原文件(?:未删除|已保留)/.test(raw) ? raw : `ZIP 未生成：${raw}；原文件已保留`;
          }
        }
      }
      const zipOnlyArchived = Boolean(zipResult && zipResult.mode === 'only' && zipResult.removedOriginal === true);
      const zipHref = zipResult && zipResult.zipFile
        ? archiveHrefForPost(folderInfo, zipResult.zipFile)
        : null;
      const zipArchiveHref = zipOnlyArchived ? zipHref : null;
      const zipDisplay = zipHref ? `${folderInfo.base}/${zipHref}` : (zipResult && zipResult.zipFile ? zipResult.zipFile : 'ZIP');

      let authorNote = '';
      if (screenshotAvailable || imgNewSaved > 0 || mediaNewSaved > 0 || gifNewSaved > 0 || meta.file || zipOnlyArchived) {
        const touch = await touchAuthor(scraped, folderInfo, useHelper, zipOnlyArchived
          ? { archiveOnly: true, archiveHref: zipArchiveHref }
          : { archiveOnly: false });
        if (touch.error) authorNote = `（作者索引更新失败：${touch.error}）`;
      }

      let zipNote = '';
      let zipIssue = '';
      let zipCleanup = '';
      if (zipError) {
        zipIssue = zipError;
      } else if (zipResult) {
        if (zipResult.cleanupError) {
          zipCleanup = zipResult.cleanupError;
        } else if (zipResult.mode === 'only') {
          zipNote = ` · 已生成 ZIP 并删除原文件：${zipDisplay}`;
        } else if (zipResult.skipped) {
          zipNote = ` · ZIP 已存在（跳过）：${zipDisplay}`;
        } else {
          zipNote = ` · 已生成 ZIP：${zipDisplay}`;
        }
      }
      const zipIssueNote = zipIssue ? ` · ${zipIssue}` : (zipCleanup ? ` · ${zipCleanup}` : '');
      const zipTail = `${zipIssueNote}${zipNote}`;

      const likeNote = autoLike ? (
        autoLike.status === 'liked' ? ' · 已补赞'
          : autoLike.status === 'already_liked' ? ' · 原本已赞'
            : autoLike.status === 'failed' ? ` · 自动点赞失败：${autoLike.error || '未知原因'}`
              : autoLike.status === 'skipped_logged_out' ? ' · 未登录，未点赞'
                : autoLike.status === 'unavailable' ? ' · 未找到可用的点赞按钮'
                  : ''
      ) : '';
      const tail = `${likeNote}${metaErrorNote}${authorNote}${helperFallbackNote}${archiveNote}${zipTail}`;
      const zipSuffix = zipIssue ? '（ZIP 未完成）'
        : (zipCleanup ? '（原文件未删除）' : (zipOnlyArchived ? '（已归档为 ZIP）' : ''));

      if (action === 'screenshot') {
        if (screenshot) {
          const refreshNote = hasArchive
            ? ` · 已覆盖当前收藏的截图${meta.file ? '并合并更新元数据' : ''}`
            : '';
          toast.set({
            kind: 'success',
            title: hasArchive ? '截图已更新' : '截图已保存',
            detail: `${folder}/${screenshot.file}${metaNote}${tail}${refreshNote}`,
            timeout: 6500,
          });
        } else {
          toast.set({ kind: 'error', title: '截图失败', detail: screenshotError || '请稍后重试。', timeout: 10000 });
        }
        return;
      }

                         
      if (screenshotAvailable && !imagesError && (!imageResults || imgNewFailed === 0) && !mediaIssue) {
        const gifSuffix = gifIssue ? '（GIF 转码未完成）' : '';
        if (hasArchive && newFileCount === 0) {
          toast.set({
            kind: 'info',
            title: zipOnlyArchived
              ? `已归档为 ZIP${gifSuffix}`
              : `收藏已存在，未重复保存${gifSuffix}${zipSuffix}`,
            detail: `${folder}/${metaNote}${tail}${reuseNote}${mediaOffNote}${gifIssueNote}${hlsNote}`,
            timeout: (gifIssue || zipIssue || zipCleanup) ? 10000 : 7000,
          });
        } else {
          let title;
          const titleParts = [];
          if (imgSaved > 0) titleParts.push(`${imgSaved} 张原图`);
          if (mediaSaved > 0) titleParts.push(`${mediaSaved} 个视频/GIF`);
          if (gifNewSaved > 0) titleParts.push(`${gifNewSaved} 个 GIF`);
          if (titleParts.length) {
            title = `已收藏：截图 + ${titleParts.join(' + ')}${gifSuffix}${zipSuffix}`;
          } else {
            title = settings.meta
              ? `已收藏：截图 + 文案${gifSuffix}${zipSuffix}`
              : (reusedScreenshot ? `截图已存在${gifSuffix}${zipSuffix}` : `截图已保存${gifSuffix}${zipSuffix}`);
          }
          toast.set({
            kind: (gifIssue || zipIssue || zipCleanup) ? 'info' : 'success',
            title,
            detail: `${folder}/${metaNote}${tail}${reuseNote}${mediaOffNote}${gifIssueNote}${hlsNote}`,
            timeout: (gifIssue || zipIssue || zipCleanup) ? 10000 : 6500,
          });
        }
      } else if (!screenshotAvailable && (imgSaved > 0 || mediaSaved > 0 || gifNewSaved > 0)) {
        const savedParts = [];
        if (imgSaved > 0) savedParts.push(`${imgSaved} 张原图`);
        if (mediaSaved > 0) savedParts.push(`${mediaSaved} 个视频/GIF`);
        if (gifNewSaved > 0) savedParts.push(`${gifNewSaved} 个 GIF`);
        const problems = [];
        if (screenshotError) problems.push(screenshotError);
        if (imagesError) problems.push(imagesError);
        else if (imgNewFailed > 0) problems.push('部分图片未能下载');
        if (mediaIssue) problems.push(mediaIssue);
        if (gifIssue) problems.push(gifIssue);
        const verb = hasArchive ? '已保留' : '已保存';
        toast.set({
          kind: 'info',
          title: `截图失败，${savedParts.join(' + ')}${verb}${zipSuffix}`,
          detail: `${problems.join('；')} ${verb} ${savedParts.join(' + ')}至 ${folder}/${tail}${mediaOffNote}${hlsNote}`,
          timeout: 10000,
        });
      } else if (!screenshotAvailable && imgSaved === 0 && mediaSaved === 0 && gifNewSaved === 0) {
        toast.set({
          kind: 'error',
          title: '保存失败',
          detail: `${screenshotError || imagesError || mediaIssue || gifIssue || mediaFirstError || (imageResults && imageResults.find((r) => !r.ok)?.error) || '请稍后重试。'}${zipTail}`,
          timeout: 10000,
        });
      } else {
        const parts = [];
        if (screenshotAvailable) parts.push(`截图 ${shotFile}${reusedScreenshot ? '（已存在）' : ''}`);
        if (scraped.images.length > 0 || imgSaved > 0) parts.push(`原图 ${imgSaved}/${scraped.images.length} 张`);
        if (media.length > 0 || mediaSaved > 0) parts.push(`视频/GIF ${mediaSaved}/${media.length} 个`);
        if (gifNewSaved > 0) parts.push(`GIF ${gifNewSaved} 个`);
        const problems = [];
        if (screenshotError) problems.push(screenshotError);
        if (imagesError) problems.push(imagesError);
        else if (imgNewFailed > 0) problems.push('部分图片未能下载');
        if (mediaIssue) problems.push(mediaIssue);
        if (gifIssue) problems.push(gifIssue);
        toast.set({
          kind: 'info',
          title: screenshotAvailable && !imagesError && imgNewFailed === 0 && mediaSaved === 0 && mediaIssue
            ? '已收藏，但视频/GIF 未保存'
            : (hlsSkipReason && !mediaError && !hlsError && mediaNewFailed === 0 && screenshotAvailable && !imagesError && imgNewFailed === 0
              ? '已收藏，但 HLS 未合并'
              : `部分内容保存失败${zipIssue ? '（ZIP 未完成）' : ''}`),
          detail: `${parts.join(' · ')}。${problems.join('；')}${tail}${reuseNote}${mediaOffNote}${hlsNote}`,
          timeout: 10000,
        });
      }
    } catch (err) {
      const message = (err && err.message) || String(err);
      if (toast) toast.set({ kind: 'error', title: '保存失败', detail: message, timeout: 10000 });
      else createToast({ kind: 'error', title: '保存失败', detail: message, timeout: 10000 });
    } finally {
      state.busy = false;
      state.actions.classList.remove('xpc-working');
      state.actions.removeAttribute('aria-busy');
      clicked.classList.remove('xpc-busy');
      if (activeKey) activePosts.delete(activeKey);
      if (article.isConnected) refreshActions(article);
    }
  }

                                                                          
                                                                           
                                                                          

  let scanTimer = 0;

  function scan() {
    if (!document.body) return;
    for (const article of document.querySelectorAll('article')) {
      if (article.parentElement && article.parentElement.closest('article')) continue;
                                                                               
                                                                     
      const target = resolveTweetTarget(article);
      if (!target) continue;
      const state = articleState.get(target);
      if (state && state.actions.isConnected && target.contains(state.actions)) continue;
      try {
        injectToolbar(target, { allowNested: target !== article });
      } catch {                            }
    }
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      scan();
    }, 220);
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      const target = mutation.target && mutation.target.nodeType === 1
        ? mutation.target
        : mutation.target && mutation.target.parentElement;
      if (target && target.closest && target.closest('.xpc-actions, .xpc-tooltip, .xpc-toast-stack')) continue;

      if (mutation.type === 'childList' && mutation.addedNodes.length) {
        let onlyOurs = true;
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== 1) { onlyOurs = false; break; }
          if (!(node.matches && (node.matches('.xpc-actions') || node.matches('.xpc-tooltip') || node.matches('.xpc-toast-stack'))) && node.id !== GALLERY_STYLE_ID) {
            onlyOurs = false;
            break;
          }
        }
        if (onlyOurs) continue;
      }
      scheduleScan();
      return;
    }
  });

  function boot() {
    if (!document.body) {
      setTimeout(boot, 150);
      return;
    }
    scan();
    try {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    } catch {              }
  }

  boot();
})();

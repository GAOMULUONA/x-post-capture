   
                                                                               
  
                                                                               
                                                                                  
                                                                                
                           
  
                                                                                   
                                                                                         
                                                                                                  
                                                                                 
                                                                                    
                                                                          
                                                                                
                                                                         
                                                                                           
   
export function installDomHelpers() {
  'use strict';

  const TARGET_ATTR = 'data-xpc-helper-target';
  const CLICK_ATTR = 'data-xpc-helper-click';
  const HIDE_CLASS = 'xpc-helper-hidden';
  const GALLERY_STYLE_ID = 'xpc-helper-gallery-style';
  const ISOLATION_STYLE_ID = 'xpc-helper-isolation-style';

                                                                               
                                                                                  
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

  const ISOLATION_CSS = `.${HIDE_CLASS} { visibility: hidden !important; opacity: 0 !important; transition: none !important; animation: none !important; }`;

  const MEDIA_URL_RE = /^https?:\/\/pbs\.twimg\.com\/media\//i;
  const TARGET_IMAGE_RE = /^https?:\/\/(?:pbs\.twimg\.com|video\.twimg\.com)\//i;
  const TRANSLATION_MARKER_RE = /显示原文|Show original|翻译自|Translated from|由\s*Grok\s*翻译|Translated by Grok|Grok\s*翻译/i;
  const MARKER_BUTTON_RE = /显示原文|Show original|翻译自|Translated from/i;
  const SHOW_ORIGINAL_RE = /show original|显示原文|查看原文|view original/i;
  const TRANSLATE_RE = /^(?!.*(?:show original|显示原文|view original|查看原文|translate bio|翻译简介|don't translate|不翻译)).*(?:\btranslate(?:\s+post)?\b|翻译(?:帖子|此帖|这条帖子|推文)?)/i;
  const CARET_LABEL_RE = /^(?:more|更多|more options|更多选项)$/i;
                                                                      
                                                                          
                                                             
  const TRANSLATION_RATING_RE = /^(?:评价(?:此|这篇|本)?翻译|翻译评价|评价翻译|翻译评分|rate (?:this|the) (?:post(?:'s|’s)? )?translation|rate this post(?:'s|’s)? translation|how (?:good|accurate|would you rate) (?:is )?this translation|この翻訳を評価|翻訳を評価|번역 평가|번역을 평가|تقييم الترجمة|calificar (?:esta|la) traducción|évaluer (?:cette|la) traduction|diese übersetzung bewerten|valuta (?:questa|la) traduzione|avaliar (?:esta|a) tradução|оценить перевод)(?:[\s:：].*)?$/i;
  const HIDE_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);

  const state = { tweetId: '', original: '', translated: '', configured: false };
                                                                                
                                                                              
                                                                          
  const hiddenOnce = new WeakSet();

                                                                          
                                                                           
                                                                          

  function collapseSpaces(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

                                                                             
                                                                               
  function normalizeText(value) {
    return String(value == null ? '' : value)
      .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

                                                                                 
  function matchProbe(expectedRaw) {
    const needle = normalizeText(expectedRaw);
    if (!needle) return null;
    return Array.from(needle).slice(0, 48).join('');
  }

  function containsExpected(visibleNorm, expectedRaw) {
    const probe = matchProbe(expectedRaw);
    if (!probe) return null;
    return visibleNorm.includes(probe);
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function isVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    if (!el.isConnected) return false;
    let rect;
    try {
      rect = el.getBoundingClientRect();
    } catch {
      return false;
    }
    if (rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    if (Number(style.opacity) <= 0.01) return false;
    let hiddenAncestor = null;
    try {
      hiddenAncestor = el.closest('[aria-hidden="true"]');
    } catch {
      hiddenAncestor = null;
    }
    if (hiddenAncestor) return false;
    return true;
  }

  function labelsOf(el) {
    const out = [];
    const add = (value) => {
      const text = collapseSpaces(value);
      if (text && !out.includes(text)) out.push(text);
    };
    if (!el) return out;
    add(el.innerText);
    if (typeof el.getAttribute === 'function') {
      add(el.getAttribute('aria-label'));
      add(el.getAttribute('title'));
    }
    return out;
  }

  function hasLabel(el, re) {
    return labelsOf(el).some((label) => re.test(label));
  }

  function own(el, article) {
    try {
      return Boolean(el) && el.closest('article') === article;
    } catch {
      return false;
    }
  }

  function clearClickMarks() {
    for (const el of document.querySelectorAll(`[${CLICK_ATTR}]`)) el.removeAttribute(CLICK_ATTR);
  }

  function markElement(el, kind) {
    clearClickMarks();
    el.setAttribute(CLICK_ATTR, '1');
    return { kind, label: labelsOf(el)[0] || '' };
  }

                                                                          
                                                                           
                                                                          

                                                                                 
                                                                              
                                                         
  function findTarget() {
    const all = Array.from(document.querySelectorAll('article'));
    for (const stale of Array.from(document.querySelectorAll(`[${TARGET_ATTR}]`))) stale.removeAttribute(TARGET_ATTR);

    const isTopLevel = (article) => !(article.parentElement && article.parentElement.closest('article'));
    const id = String(state.tweetId || '');
    const statusRe = id ? new RegExp(`/status/${escapeRegExp(id)}(?=$|[/?#])`) : null;

    const matchesOwnStatus = (article) => {
      if (!statusRe) return false;
      const links = article.querySelectorAll('a[href*="/status/"]');
      for (const link of links) {
        if (link.closest('article') !== article) continue;
        if (statusRe.test(link.getAttribute('href') || '')) return true;
      }
      return false;
    };

    const matches = all.filter(matchesOwnStatus);
    let target = matches.find(isTopLevel) || matches[0] || null;
    let matchedBy = target ? 'status-link' : null;
    if (!target) {
      target = all.find(isTopLevel) || all[0] || null;
      if (target) matchedBy = 'fallback-first';
    }
    if (target) target.setAttribute(TARGET_ATTR, '1');

    return {
      target,
      matchedBy,
      articleCount: all.length,
      topLevelCount: all.filter(isTopLevel).length,
    };
  }

  function currentArticle() {
    const tagged = document.querySelector(`article[${TARGET_ATTR}="1"]`);
    if (tagged && tagged.isConnected) return tagged;
    return findTarget().target;
  }

  function findAndTag() {
    const found = findTarget();
    return {
      articleFound: Boolean(found.target),
      matchedBy: found.matchedBy,
      articleCount: found.articleCount,
      topLevelCount: found.topLevelCount,
    };
  }

                                                                          
                                                                           
                                                                          

  function findTranslateButton(article) {
    const nodes = article.querySelectorAll('button, [role="button"], a[role="button"]');
    for (const el of nodes) {
      if (!own(el, article) || !isVisible(el)) continue;
      if (hasLabel(el, TRANSLATE_RE)) return el;
    }
    return null;
  }

  function findCaret(article) {
                                            
    for (const el of article.querySelectorAll('[data-testid="caret"]')) {
      if (own(el, article) && isVisible(el)) return el;
    }
                                          
    for (const el of article.querySelectorAll('button, [role="button"]')) {
      if (!own(el, article) || !isVisible(el)) continue;
      if (labelsOf(el).some((label) => CARET_LABEL_RE.test(label))) return el;
    }
                                                                     
    for (const el of article.querySelectorAll('button[aria-haspopup="menu"], [role="button"][aria-haspopup="menu"]')) {
      if (own(el, article) && isVisible(el)) return el;
    }
    return null;
  }

  function findMenuItem() {
                                                                 
    const directSelectors = [
      '[role="menuitem"]',
      '[role="menu"] button',
      '[role="menu"] [role="button"]',
      '[role="menu"] a',
      '[data-testid="Dropdown"] [role="menuitem"]',
      '[data-testid="Dropdown"] [role="button"]',
    ];
    for (const selector of directSelectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (!isVisible(el)) continue;
        if (hasLabel(el, TRANSLATE_RE)) return el;
      }
    }
                                                                            
    for (const root of document.querySelectorAll('[role="menu"], [data-testid="Dropdown"]')) {
      for (const el of root.querySelectorAll('button, [role="menuitem"], [role="button"], a, span, div')) {
        if (!isVisible(el)) continue;
        if (!hasLabel(el, TRANSLATE_RE)) continue;
        return el.closest('button, [role="menuitem"], [role="button"], a') || el;
      }
    }
    return null;
  }

  function findShowOriginal(article) {
    const nodes = article.querySelectorAll('button, [role="button"], a');
    for (const el of nodes) {
      if (!own(el, article) || !isVisible(el)) continue;
      if (hasLabel(el, SHOW_ORIGINAL_RE)) return el;
    }
    return null;
  }

  function hasTranslationMarkers(article, rawText) {
    if (TRANSLATION_MARKER_RE.test(String(rawText || ''))) return true;
    for (const el of article.querySelectorAll('button, [role="button"], a')) {
      if (!own(el, article) || !isVisible(el)) continue;
      if (labelsOf(el).some((label) => MARKER_BUTTON_RE.test(label))) return true;
    }
    return false;
  }

     
                                                                 
                                                                       
                                                                              
                                                                              
                                                     
     
  function hideTranslationRating() {
    const article = currentArticle();
    if (!article) return { ok: false, hidden: 0, error: 'article not found' };
    const rows = [];
    const addRow = (row) => {
      if (!row || !row.isConnected) return;
      if (rows.some((existing) => existing === row || existing.contains(row) || row.contains(existing))) return;
      rows.push(row);
    };
    const isRatingLabel = (value) => {
      const text = collapseSpaces(value);
      return text.length >= 4 && text.length <= 160 && TRANSLATION_RATING_RE.test(text);
    };
    const nodes = Array.from(article.querySelectorAll('div, section, span, p'));
    for (const el of nodes) {
      if (!own(el, article) || !isVisible(el)) continue;
      const labels = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title')].map(collapseSpaces);
      if (!labels.some(isRatingLabel)) continue;

      let row = null;
      let node = el;
      for (let depth = 0; depth < 5 && node && node.parentElement && node.parentElement !== article; depth += 1) {
        const text = collapseSpaces(node.innerText || '');
        let rect;
        try {
          rect = node.getBoundingClientRect();
        } catch {
          rect = null;
        }
        if (rect && rect.height > 0 && rect.height <= 90 && text.length >= 4 && text.length <= 120) {
          const controls = node.querySelectorAll('button, [role="button"], a').length;
          if (controls >= 2 || /[👍👎]/.test(text)) {
            row = node;
            break;
          }
        }
        node = node.parentElement;
      }
      if (!row) {
        const parent = el.parentElement;
        if (parent && parent !== article) {
          const text = collapseSpaces(parent.innerText || '');
          let rect;
          try {
            rect = parent.getBoundingClientRect();
          } catch {
            rect = null;
          }
          if (rect && rect.height > 0 && rect.height <= 80 && text.length >= 4 && text.length <= 120) row = parent;
        }
      }
      addRow(row || el);
    }
    for (const row of rows) {
      try {
        row.style.setProperty('display', 'none', 'important');
        row.setAttribute('data-xpc-helper-rating-hidden', '1');
      } catch {
                                               
      }
    }
    return { ok: true, hidden: rows.length };
  }

                                                                          
  function findActionGroup(article) {
    if (!article) return null;
    const groups = Array.from(article.querySelectorAll('[role="group"]')).filter((group) => own(group, article) && isVisible(group));
    const ACTION_LABEL_RE = /(reply|repost|like|bookmark|share|回复|转发|喜欢|赞|收藏|书签|分享)/i;
    const likeSelector = '[data-engagement-action="like"], [data-engagement-action="unlike"], [data-testid="like"], [data-testid="unlike"], button[aria-label*="Like" i], button[aria-label*="喜欢"], button[aria-label*="已喜欢"]';
    for (const group of groups) {
      if (group.querySelector(likeSelector)) return group;
      const label = [group.getAttribute('aria-label') || '', group.innerText || ''].join(' ');
      if (ACTION_LABEL_RE.test(label) && group.querySelectorAll('button, [role="button"]').length >= 3) return group;
    }
    let like = null;
    try {
      like = Array.from(article.querySelectorAll(likeSelector)).find((el) => own(el, article) && isVisible(el)) || null;
    } catch {
      like = null;
    }
    if (like) {
      const group = like.closest('[role="group"]');
      if (group && own(group, article)) return group;
    }
    return null;
  }

  function snapshot() {
    const found = findTarget();
    const article = found.target;
    const originalProvided = Boolean(normalizeText(state.original));
    const translatedProvided = Boolean(normalizeText(state.translated));
    if (!article) {
      return {
        articleFound: false,
        matchedBy: null,
        articleCount: found.articleCount,
        topLevelCount: found.topLevelCount,
        textLength: 0,
        markers: false,
        showOriginalAvailable: false,
        translateButton: null,
        caret: null,
        matchedOriginal: null,
        matchedTranslated: null,
        originalProvided,
        translatedProvided,
      };
    }

    const rawText = article.innerText || article.textContent || '';
    const visibleNorm = normalizeText(rawText);
    const markers = hasTranslationMarkers(article, rawText);
    const showOriginal = findShowOriginal(article);
    const translateButton = findTranslateButton(article);
    const caret = findCaret(article);
    const matchedOriginal = originalProvided ? containsExpected(visibleNorm, state.original) === true : null;
    const matchedTranslated = translatedProvided ? containsExpected(visibleNorm, state.translated) === true : null;

    return {
      articleFound: true,
      matchedBy: found.matchedBy,
      articleCount: found.articleCount,
      topLevelCount: found.topLevelCount,
      textLength: rawText.length,
      markers,
      showOriginalAvailable: Boolean(showOriginal),
      translateButton: translateButton ? (labelsOf(translateButton)[0] || 'translate') : null,
      caret: caret ? (labelsOf(caret)[0] || 'more') : null,
      matchedOriginal,
      matchedTranslated,
      originalProvided,
      translatedProvided,
    };
  }

  function markTranslateButton() {
    const article = currentArticle();
    if (!article) return null;
    const el = findTranslateButton(article);
    return el ? markElement(el, 'translate-button') : null;
  }

  function markCaret() {
    const article = currentArticle();
    if (!article) return null;
    const el = findCaret(article);
    return el ? markElement(el, 'more') : null;
  }

  function markMenuItem() {
    const el = findMenuItem();
    return el ? markElement(el, 'translate-menu') : null;
  }

  function markShowOriginal() {
    const article = currentArticle();
    if (!article) return null;
    const el = findShowOriginal(article);
    return el ? markElement(el, 'show-original') : null;
  }

                                                                                 
                                                                     
  function pressMarked() {
    const el = document.querySelector(`[${CLICK_ATTR}="1"]`);
    if (!el) return false;
    try {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      el.click();
      return true;
    } catch {
      return false;
    }
  }

                                                                          
                                                                           
                                                                          

  function mediaUrlOf(img) {
    return img.currentSrc || img.getAttribute('src') || img.src || '';
  }

  function isOwnArticleImage(img, article) {
    return img.closest('article') === article;
  }

  function findGalleryScrollers(article) {
    const found = [];
    for (const img of article.querySelectorAll('img')) {
      if (!isOwnArticleImage(img, article)) continue;
      if (!MEDIA_URL_RE.test(mediaUrlOf(img))) continue;
      let node = img.parentElement;
      while (node && node !== article) {
        const style = window.getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 8) {
          const kids = Array.from(node.children);
          const mediaKids = kids.filter((kid) => Array.from(kid.querySelectorAll('img')).some((im) => (
            isOwnArticleImage(im, article) && MEDIA_URL_RE.test(mediaUrlOf(im))
          )));
          if (mediaKids.length >= 2 && mediaKids.length === kids.length) {
            if (!found.some((entry) => entry.scroller === node)) found.push({ scroller: node });
            break;
          }
        }
        node = node.parentElement;
      }
    }
    return found;
  }

  function expandGalleries() {
    const article = currentArticle();
    if (!article) return { ok: false, count: 0, error: 'article not found' };
    const scrollers = findGalleryScrollers(article);
    if (!scrollers.length) return { ok: true, count: 0 };

    let styleEl = document.getElementById(GALLERY_STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = GALLERY_STYLE_ID;
      styleEl.textContent = GALLERY_CSS;
      (document.head || document.documentElement).appendChild(styleEl);
    }

    const tag = (el, cls) => {
      if (!el || el === article || el === document.body || el === document.documentElement) return;
      el.classList.add(cls);
    };

    for (const item of scrollers) {
      const scroller = item.scroller;
      tag(scroller, 'xpc-gal-scroller');
      for (const child of Array.from(scroller.children)) tag(child, 'xpc-gal-slide');

      let node = scroller.parentElement;
      while (node && node !== article) {
        const style = window.getComputedStyle(node);
        if (style.position === 'absolute' || style.position === 'fixed') tag(node, 'xpc-gal-unabs');
        if (parseFloat(style.paddingBottom) > 20) tag(node, 'xpc-gal-unpad');
        if (style.height !== 'auto' && style.overflow === 'hidden' && parseFloat(style.height) > 80) tag(node, 'xpc-gal-unheight');
        if (parseFloat(style.marginLeft) < 0 || parseFloat(style.marginRight) < 0) tag(node, 'xpc-gal-unmargin');
        node = node.parentElement;
      }

                                                                                 
      let root = scroller.parentElement;
      for (let depth = 0; depth < 4 && root && root !== article; depth += 1) {
        const arrowSiblings = Array.from(root.children).filter((sibling) => {
          if (sibling === scroller || sibling.contains(scroller)) return false;
          const style = window.getComputedStyle(sibling);
          return (style.position === 'absolute' || style.position === 'fixed')
            && Boolean(sibling.querySelector('button')) && !sibling.querySelector('img');
        });
        if (arrowSiblings.length) {
          for (const sibling of arrowSiblings) tag(sibling, 'xpc-gal-hide');
          break;
        }
        root = root.parentElement;
      }
    }

    return { ok: true, count: scrollers.length };
  }

                                                                          
                                                                           
                                                                          

                                                                              
                                                                                
                                                                       
  function isolate() {
    const article = currentArticle();
    if (!article) return { ok: false, hidden: 0, error: 'article not found' };
                                                                         
                                                            
    try { hideTranslationRating(); } catch {                   }

    let styleEl = document.getElementById(ISOLATION_STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = ISOLATION_STYLE_ID;
      styleEl.textContent = ISOLATION_CSS;
      (document.head || document.documentElement).appendChild(styleEl);
    }

    let hidden = 0;
    let node = article;
    while (node && node !== document.body) {
      const parent = node.parentElement;
      if (!parent) break;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node) continue;
        if (HIDE_SKIP_TAGS.has(sibling.tagName)) continue;
        if (!sibling.classList.contains(HIDE_CLASS)) sibling.classList.add(HIDE_CLASS);
        if (!hiddenOnce.has(sibling)) {
          hiddenOnce.add(sibling);
          hidden += 1;
        }
      }
      node = parent;
    }
    return { ok: true, hidden };
  }

                                                                          
                                                                           
                                                                          

  function measureClip() {
    const article = currentArticle();
    if (!article) return { ok: false };
    const rect = article.getBoundingClientRect();
    const actionGroup = findActionGroup(article);
    let actionBottom = null;
    if (actionGroup) {
      try {
        const actionRect = actionGroup.getBoundingClientRect();
        const relativeBottom = actionRect.bottom - rect.top;
        if (Number.isFinite(relativeBottom) && relativeBottom > 0) actionBottom = relativeBottom;
      } catch {
        actionBottom = null;
      }
    }
    const scrollX = window.scrollX || window.pageXOffset || 0;
    const scrollY = window.scrollY || window.pageYOffset || 0;
    const docEl = document.documentElement;
    const body = document.body;
    const docWidth = Math.max(docEl ? docEl.scrollWidth : 0, body ? body.scrollWidth : 0, window.innerWidth || 0);
    const docHeight = Math.max(docEl ? docEl.scrollHeight : 0, body ? body.scrollHeight : 0, window.innerHeight || 0);
    return {
      ok: true,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      actionFound: Boolean(actionGroup),
      actionBottom,
      scrollX,
      scrollY,
      docWidth,
      docHeight,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  }

  function scrollTop() {
    window.scrollTo(0, 0);
    return { scrollX: window.scrollX || 0, scrollY: window.scrollY || 0 };
  }

                                                                          
                                                                           
                                                                          

                                                                              
                                                                                  
                                                              
  function targetImages(article) {
    return Array.from(article.querySelectorAll('img')).filter((img) => {
      const src = img.currentSrc || img.getAttribute('src') || img.src || '';
      return TARGET_IMAGE_RE.test(src);
    });
  }

  function imagePending(img) {
    return !(img.complete && img.naturalWidth > 0);
  }

  function imageInfo(img) {
    const src = img.currentSrc || img.getAttribute('src') || '';
    return {
      src: src.length > 160 ? `${src.slice(0, 160)}…` : src,
      complete: Boolean(img.complete),
      naturalWidth: img.naturalWidth || 0,
    };
  }

  function imageStatus() {
    const article = currentArticle();
    if (!article) return { ok: false, total: 0, pending: [] };
    const imgs = targetImages(article);
    return { ok: true, total: imgs.length, pending: imgs.filter(imagePending).map(imageInfo) };
  }

                                                                               
                                                                                
                                                                             
                                                   
  async function loadImages(perImageTimeoutMs) {
    const article = currentArticle();
    if (!article) return { ok: false, total: 0, pending: [] };
    const imgs = targetImages(article);
    const timeoutMs = Math.max(250, Number(perImageTimeoutMs) || 2500);
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const nextFrame = () => new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = setTimeout(finish, 300);
      try {
        requestAnimationFrame(() => {
          clearTimeout(timer);
          finish();
        });
      } catch {
        clearTimeout(timer);
        finish();
      }
    });
    const waitForImage = (img) => new Promise((resolve) => {
      if (img.complete) {
        resolve();
        return;
      }
      let timer = null;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        img.removeEventListener('load', finish);
        img.removeEventListener('error', finish);
        resolve();
      };
      img.addEventListener('load', finish);
      img.addEventListener('error', finish);
      timer = setTimeout(finish, timeoutMs);
    });

    for (const img of imgs) {
      if (!imagePending(img)) continue;
      try {
        img.scrollIntoView({ block: 'center', inline: 'center' });
      } catch {
                    
      }
      await waitForImage(img);
      await sleep(120);
      if (imagePending(img)) await sleep(250);
    }

    window.scrollTo(0, 0);
    await nextFrame();
    await nextFrame();

    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      if (!imgs.some(imagePending)) break;
      await sleep(200);
    }
    return { ok: true, total: imgs.length, pending: imgs.filter(imagePending).map(imageInfo) };
  }

                                                                          
                                                                           
                                                                          

  function checkLiked() {
    const article = currentArticle();
    if (!article) return { liked: null, source: 'no-article', label: null };
    const ownAll = (selector) => Array.from(article.querySelectorAll(selector)).filter((el) => own(el, article));

                          
    const unlike = ownAll('[data-testid="unlike"]');
    if (unlike.length) return { liked: true, source: 'data-testid=unlike', label: labelsOf(unlike[0])[0] || null };
    const like = ownAll('[data-testid="like"]');
    if (like.length) return { liked: false, source: 'data-testid=like', label: labelsOf(like[0])[0] || null };

                                          
    for (const el of ownAll('[data-engagement-action]')) {
      const action = String(el.getAttribute('data-engagement-action') || '').toLowerCase();
      if (!action.includes('like')) continue;
      const button = el.matches('button') ? el : (el.querySelector('button') || el);
      const pressed = String(button.getAttribute('aria-pressed') || el.getAttribute('aria-pressed') || '').toLowerCase();
      const label = labelsOf(button)[0] || '';
      const explicitlyLiked = /un-?like/.test(action) || pressed === 'true'
        || /取消喜欢|取消赞|已喜欢|已赞|\bunlike\b|\bliked\b/i.test(label);
      if (explicitlyLiked) return { liked: true, source: `data-engagement-action=${action}`, label: label || null };
      return { liked: false, source: `data-engagement-action=${action}`, label: label || null };
    }

                                                                    
    for (const el of ownAll('button, [role="button"]')) {
      const rawLabel = [el.getAttribute('aria-label') || '', el.getAttribute('title') || ''].join(' ').replace(/\s+/g, ' ').trim();
      if (!rawLabel) continue;
      if (/取消喜欢|取消赞|已喜欢|已赞|\bunlike\b|\bliked\b/i.test(rawLabel)) {
        return { liked: true, source: 'aria-label', label: rawLabel };
      }
      if (/喜欢|点赞|赞|\blike\b/i.test(rawLabel)) {
        const pressed = String(el.getAttribute('aria-pressed') || '').toLowerCase();
        return { liked: pressed === 'true', source: 'aria-label', label: rawLabel };
      }
    }

    return { liked: null, source: 'unknown', label: null };
  }

                                                                          
                                                                           
                                                                          

  function pageInfo() {
    const text = document.body && typeof document.body.innerText === 'string' ? document.body.innerText.slice(0, 800) : '';
    return {
      url: location.href,
      title: document.title || '',
      hasArticle: Boolean(document.querySelector('article')),
      loginForm: Boolean(document.querySelector('input[name="text"], input[autocomplete="username"], input[name="password"]')),
      loginHint: /log in to x|sign in to x|登录\s*x|登录推特|create your account|join x/i.test(text),
    };
  }

  window.__xpc = {
    __installed: true,
    configure(next) {
      state.tweetId = next && next.tweetId != null ? String(next.tweetId) : '';
      state.original = next && typeof next.original === 'string' ? next.original : '';
      state.translated = next && typeof next.translated === 'string' ? next.translated : '';
      state.configured = true;
      return true;
    },
    findAndTag,
    snapshot,
    markTranslateButton,
    markCaret,
    markMenuItem,
    markShowOriginal,
    pressMarked,
    hideTranslationRating,
    expandGalleries,
    isolate,
    measureClip,
    scrollTop,
    loadImages,
    imageStatus,
    checkLiked,
    pageInfo,
  };
}

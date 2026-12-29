   
                        
  
                                                                              
                                                                             
                                                                               
                                                                             
                                                             
  
                                                                            
                                                      
   
import { installDomHelpers } from './dom.mjs';
import { detectLoggedIn } from './browser.mjs';
import {
  PathValidationError,
  validateFolder,
  validatePngFileName,
  resolveInsideRoot,
  writeFileWithMode,
  replaceFileWithMode,
  readPngSize,
  friendlyFsError,
} from './paths.mjs';
import {
  JobError,
  errorMessage,
  firstLine,
  isPlainObject,
  isLoginUrl,
  looksLikeBrowserGone,
  sleep,
  withTimeout,
} from './util.mjs';

                                                                             
                                                                                
                                                           
const JOB_BUDGET_MS = 170000;
const LIKE_WAIT_MS = 3000;
const MENU_WAIT_MS = 2500;
                                                                           
                                                                        
                                                                 
const ACTION_BOTTOM_PADDING = 8;
const IMAGE_LOAD_PER_IMAGE_MS = 2500;
const IMAGE_PENDING_WAIT_MS = 2000;
const VIEWPORT_HARD_MAX = 20000;
const CLICK_SELECTOR = '[data-xpc-helper-click="1"]';

const LOGIN_REQUIRED_MESSAGE = '需要登录 X 或登录已失效：Helper 被重定向到登录页。请先停止 Helper，运行 helper/login.cmd 登录 X 后再试。';

function remainingMs(deadline) {
  return Math.max(0, deadline - Date.now());
}

function ensureTime(deadline, stage, reserveMs = 1500) {
  if (remainingMs(deadline) < reserveMs) {
    throw new JobError(`截图作业超过内部总时长上限（${Math.round(JOB_BUDGET_MS / 1000)} 秒），已在“${stage}”阶段中止。请检查网络与 X 页面状态后重试。`);
  }
}

function boundedTimeout(deadline, desiredMs, minimumMs = 1000) {
  return Math.max(minimumMs, Math.min(desiredMs, remainingMs(deadline)));
}

async function callXpc(page, state, method, ...args) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const installed = await page.evaluate(() => Boolean(window.__xpc && window.__xpc.__installed === true));
      if (!installed) await page.evaluate(installDomHelpers);
                                                                                       
      await page.evaluate((cfg) => window.__xpc.configure(cfg), state);
      return await page.evaluate(({ name, payload }) => window.__xpc[name](...payload), { name: method, payload: args });
    } catch (err) {
      lastError = err;
      const message = errorMessage(err);
      const transient = /Execution context was destroyed|Cannot find context|Cannot read properties of undefined|undefined is not an object/i.test(message);
      if (attempt < 2 && transient) {
        await sleep(300);
        continue;
      }
      throw err;
    }
  }
  throw lastError || new Error('Helper 页面脚本不可用');
}

async function clickMarked(page) {
  try {
    await page.locator(CLICK_SELECTOR).first().click({ timeout: 2500 });
    return 'playwright';
  } catch {
    try {
      const ok = await page.evaluate(() => Boolean(window.__xpc && window.__xpc.pressMarked && window.__xpc.pressMarked()));
      return ok ? 'dom' : null;
    } catch {
      return null;
    }
  }
}

async function safeSnapshot(page, state, fallback) {
  try {
    return await callXpc(page, state, 'snapshot');
  } catch {
    return fallback;
  }
}

async function waitForSnapshot(page, state, predicate, timeoutMs, intervalMs = 250) {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let last = null;
  for (;;) {
    try {
      last = await callXpc(page, state, 'snapshot');
    } catch (err) {
      if (looksLikeBrowserGone(err)) throw err;
                                                                                        
    }
    if (last && predicate(last)) return { ok: true, snapshot: last };
    if (Date.now() >= deadline) return { ok: false, snapshot: last };
    await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
  }
}

async function readPageInfo(page) {
  try {
    return await page.evaluate(() => {
      const text = document.body && typeof document.body.innerText === 'string' ? document.body.innerText.slice(0, 800) : '';
      return {
        url: location.href,
        hasArticle: Boolean(document.querySelector('article')),
        loginForm: Boolean(document.querySelector('input[name="text"], input[autocomplete="username"], input[name="password"]')),
        loginHint: /log in to x|sign in to x|登录\s*x|登录推特|create your account|join x/i.test(text),
      };
    });
  } catch {
    let url = '';
    try {
      url = page.url();
    } catch {
      url = '';
    }
    return { url, hasArticle: false, loginForm: false, loginHint: false };
  }
}

function missingArticleMessage(info, currentUrl, config, timedOut) {
  if (isLoginUrl(currentUrl) || isLoginUrl(info && info.url) || (info && (info.loginForm || info.loginHint))) {
    return LOGIN_REQUIRED_MESSAGE;
  }
  const where = firstLine((info && info.url) || currentUrl || '未知页面', 180);
  return `未找到帖子 article（${timedOut ? `等待约 ${config.pageTimeoutMs}ms 超时` : '页面未渲染'}）。帖子可能已删除、受保护、需要登录，或 X 的页面结构/网络异常。页面地址：${where}`;
}

   
                                                                         
                                                                               
   
function normalizeExpected(display) {
  if (!display) return null;
  for (const key of ['expected', 'displayed']) {
    const raw = display[key];
    if (typeof raw !== 'string') continue;
    const value = raw.trim().toLowerCase();
    if (value === 'translated' || value === 'original') return value;
  }
  return null;
}

function parseTweetTarget(rawUrl, rawTweetId) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) throw new JobError('缺少 tweetUrl（帖子链接）。');
  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new JobError('tweetUrl 不是有效的链接。');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new JobError('tweetUrl 必须使用 http(s) 链接。');
  if (url.username || url.password) throw new JobError('tweetUrl 不能包含用户名或密码。');
  const host = url.hostname.toLowerCase();
  const hostAllowed = host === 'x.com' || host === 'twitter.com' || host.endsWith('.x.com') || host.endsWith('.twitter.com');
  if (!hostAllowed) throw new JobError('tweetUrl 必须是 x.com 或 twitter.com 的帖子链接。');
  const defaultPort = url.protocol === 'https:' ? '443' : '80';
  if (url.port && url.port !== defaultPort) throw new JobError('tweetUrl 不能使用非标准端口。');

  const segments = url.pathname.split('/').filter(Boolean);
  let urlTweetId = null;
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (segments[i].toLowerCase() !== 'status') continue;
    if (/^\d{1,25}$/.test(segments[i + 1])) {
      urlTweetId = segments[i + 1];
      break;
    }
  }
  let tweetId = rawTweetId == null ? '' : String(rawTweetId).trim();
  if (!tweetId) tweetId = urlTweetId || '';
  if (!/^\d{1,25}$/.test(tweetId)) throw new JobError('tweetId 无效：应为 1–25 位数字形式的帖子 ID。');
  if (!urlTweetId) throw new JobError(`tweetUrl 的路径中缺少 /status/${tweetId}。`);
  if (urlTweetId !== tweetId) throw new JobError(`tweetUrl 中的帖子 ID（${urlTweetId}）与 tweetId（${tweetId}）不一致。`);

  url.hash = '';
  return { tweetId, tweetUrl: url.href };
}

function validateScreenshotRequest(body, config) {
  if (!isPlainObject(body)) throw new JobError('请求体必须是 JSON 对象。');
  const { tweetId, tweetUrl } = parseTweetTarget(body.tweetUrl, body.tweetId);
  let folder;
  let fileName;
  try {
    folder = validateFolder(body.folder);
    fileName = validatePngFileName(body.fileName);
  } catch (err) {
    if (err instanceof PathValidationError) throw new JobError(err.message);
    throw err;
  }
  const scale = Number(body.scale) === 1 ? 1 : 2;
  const expectLiked = body.expectLiked === true;
                                                                        
                                                                          
                                                           
  const overwrite = body.overwrite === true;
  const rawDisplay = isPlainObject(body.display) ? body.display : null;
  const expected = rawDisplay ? normalizeExpected(rawDisplay) : null;
  const original = rawDisplay && typeof rawDisplay.original === 'string' && rawDisplay.original.trim() ? rawDisplay.original : '';
  const translated = rawDisplay && typeof rawDisplay.translated === 'string' && rawDisplay.translated.trim() ? rawDisplay.translated : null;
  return {
    tweetId,
    tweetUrl,
    folder,
    fileName,
    scale,
    expectLiked,
    overwrite,
    display: { expected, original, translated },
  };
}

async function openAndFindArticle(page, state, req, config, deadline, warnings, logger) {
  let navError = null;
  let navResponse = null;
  const onResponse = (response) => {
    try {
      if (response.request().isNavigationRequest()) navResponse = response;
    } catch {
                                       
    }
  };
  page.on('response', onResponse);
  try {
    await page.goto(req.tweetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: boundedTimeout(deadline, config.pageTimeoutMs, 1000),
    });
  } catch (err) {
    navError = err;
  } finally {
    page.off('response', onResponse);
  }
  const navStatus = navResponse ? navResponse.status() : null;
  if (navStatus !== null) logger.info(`打开帖子响应：HTTP ${navStatus}（${req.tweetUrl}）`);
  if (isLoginUrl(page.url())) throw new JobError(LOGIN_REQUIRED_MESSAGE);

  if (navError) {
    let hasArticle = false;
    try {
      hasArticle = await page.evaluate(() => Boolean(document.querySelector('article')));
    } catch {
      hasArticle = false;
    }
    if (!hasArticle) {
      const raw = errorMessage(navError);
      if (/Timeout/i.test(raw)) {
        throw new JobError(`打开帖子超时（${config.pageTimeoutMs}ms）。请检查网络/代理，确认可以访问 x.com 后重试。`);
      }
      if (/ERR_HTTP_RESPONSE_CODE_FAILURE/i.test(raw)) {
        throw new JobError(
          `打开帖子失败：X 返回 HTTP ${navStatus === null ? '4xx/5xx' : navStatus}（${req.tweetUrl}）。`
          + '请检查 Helper 浏览器 User-Agent 是否被 X 识别、Helper profile 登录状态，或稍后重试。',
        );
      }
      throw new JobError(`打开帖子失败：${firstLine(raw, 200)}`);
    }
    warnings.push(`页面没有在超时内完成加载事件，但已出现 article，继续尝试截图（${firstLine(errorMessage(navError), 100)}）。`);
    logger.warn(`页面加载事件超时/失败，但 article 已出现，继续：${firstLine(errorMessage(navError), 160)}`);
  }

  ensureTime(deadline, '等待帖子内容');
  let selectorError = null;
  try {
    await page.waitForSelector('article', {
      state: 'attached',
      timeout: boundedTimeout(deadline, config.pageTimeoutMs, 1000),
    });
  } catch (err) {
    selectorError = err;
  }
  if (isLoginUrl(page.url())) throw new JobError(LOGIN_REQUIRED_MESSAGE);
  if (selectorError) {
    const info = await readPageInfo(page);
    throw new JobError(missingArticleMessage(info, page.url(), config, true));
  }

  await callXpc(page, state, 'findAndTag');
  const textDeadline = Math.min(deadline, Date.now() + config.pageTimeoutMs);
  let snap = null;
  for (;;) {
    snap = await callXpc(page, state, 'snapshot');
    if (isLoginUrl(page.url())) throw new JobError(LOGIN_REQUIRED_MESSAGE);
    if (snap && snap.articleFound && snap.textLength > 0) break;
    if (Date.now() >= textDeadline) break;
    await sleep(250);
  }
  if (isLoginUrl(page.url())) throw new JobError(LOGIN_REQUIRED_MESSAGE);
  if (!snap || !snap.articleFound) {
    const info = await readPageInfo(page);
    throw new JobError(missingArticleMessage(info, page.url(), config, false));
  }
  if (snap.textLength === 0) {
    throw new JobError('已找到帖子 article，但未能读取到正文内容（页面可能尚未加载完成，或 X 的页面结构已变化）。请稍后重试。');
  }
  if (snap.matchedBy === 'fallback-first') {
    logger.warn('未找到包含 tweetId 的状态链接，退回使用页面中的第一个 article（请核对截图是否为目标帖子）。');
  }
  return snap;
}

   
                                                                            
                                                                        
                                                                
   
async function applyDisplayState(page, state, requestedExpected, config, warnings, deadline) {
  const hasOriginal = Boolean(state.original);
  const hasTranslated = Boolean(state.translated);

  function stateOf(snap) {
    const translated = Boolean(snap && (snap.markers || (hasTranslated && snap.matchedTranslated === true)));
    const matchedOriginal = hasOriginal ? Boolean(snap && snap.matchedOriginal === true) : !translated;
    const matchedTranslated = hasTranslated ? Boolean(snap && snap.matchedTranslated === true) : translated;
    const rawOriginal = hasOriginal ? Boolean(snap && snap.matchedOriginal === true) : null;
    return { translated, matchedOriginal, matchedTranslated, rawOriginal };
  }

  function makeResult(snap, expected, action, warning, matched, overrides = {}) {
    const st = stateOf(snap);
    return {
      expected,
      matched,
      action,
      matchedOriginal: overrides.matchedOriginal !== undefined ? overrides.matchedOriginal : st.matchedOriginal,
      matchedTranslated: overrides.matchedTranslated !== undefined ? overrides.matchedTranslated : st.matchedTranslated,
      warning: warning || null,
    };
  }

  const snap0 = await callXpc(page, state, 'snapshot');
  if (!snap0 || !snap0.articleFound) throw new JobError('未能定位帖子 article，无法匹配显示状态。');

                                                                              
  if (!requestedExpected) {
    const st = stateOf(snap0);
    return {
      expected: st.translated ? 'translated' : 'original',
      matched: true,
      action: 'none',
      matchedOriginal: st.matchedOriginal,
      matchedTranslated: st.matchedTranslated,
      warning: null,
    };
  }

  if (requestedExpected === 'original') {
    const st0 = stateOf(snap0);
    if (st0.matchedOriginal) return makeResult(snap0, 'original', 'none', null, true);

                                                                                  
                                                                     
    if (!st0.translated) {
      const warning = hasOriginal
        ? '未在 Helper 页面文本中匹配到期望的原文，但页面没有译文标记；按“原文”状态继续截图（帖子可能被折叠/截断，或 X 的文本已变化）。'
        : null;
      if (warning) warnings.push(warning);
      return makeResult(snap0, 'original', 'none', warning, true, { matchedOriginal: true });
    }

    const marked = await callXpc(page, state, 'markShowOriginal');
    if (!marked) {
      const warning = '期望显示原文，但页面上没有找到可见的“显示原文 / Show original”控件；无法切回原文，截图可能仍是译文。';
      warnings.push(warning);
      return makeResult(snap0, 'original', 'none', warning, false);
    }
    const how = await clickMarked(page);
    if (!how) {
      const warning = '期望显示原文，但点击“显示原文 / Show original”失败（控件可能已消失或被 X 重渲染）；截图可能仍是译文。';
      warnings.push(warning);
      return makeResult(await safeSnapshot(page, state, snap0), 'original', 'none', warning, false);
    }
    const waitMs = Math.min(config.translationWaitMs, remainingMs(deadline));
    const waited = await waitForSnapshot(page, state, (snap) => stateOf(snap).matchedOriginal, waitMs);
    const finalSnap = waited.snapshot || snap0;
    if (stateOf(finalSnap).matchedOriginal) return makeResult(finalSnap, 'original', 'show-original', null, true);
    const warning = '已点击“显示原文 / Show original”，但等待时间内没有切回期望的原文；截图可能仍是译文。';
    warnings.push(warning);
    return makeResult(finalSnap, 'original', 'show-original', warning, false);
  }

                                       
  const st0 = stateOf(snap0);
  if (st0.matchedTranslated) return makeResult(snap0, 'translated', 'none', null, true);

                                                                              
                                                                                   
  if (st0.translated && st0.rawOriginal !== true) {
    const warning = '页面已显示译文，但未匹配到期望的译文文本（X 给出的译文可能与当前页不同，或文本被折叠/截断）；未再点击翻译。';
    warnings.push(warning);
    return makeResult(snap0, 'translated', 'none', warning, false);
  }

                                                                      
  let action = 'none';
  let clicked = false;

                                                               
  const translateMark = await callXpc(page, state, 'markTranslateButton');
  if (translateMark) {
    const how = await clickMarked(page);
    if (how) {
      clicked = true;
      action = 'translate-button';
    }
  }

                                                    
  if (!clicked) {
    const caretMark = await callXpc(page, state, 'markCaret');
    if (caretMark) {
      const howCaret = await clickMarked(page);
      if (howCaret) {
        const menuDeadline = Date.now() + Math.min(MENU_WAIT_MS, remainingMs(deadline));
        let itemFound = false;
        for (;;) {
          let item = null;
          try {
            item = await callXpc(page, state, 'markMenuItem');
          } catch (err) {
            if (looksLikeBrowserGone(err)) throw err;
            item = null;
          }
          if (item) {
            itemFound = true;
            break;
          }
          if (Date.now() >= menuDeadline) break;
          await sleep(200);
        }
        if (itemFound) {
          const howItem = await clickMarked(page);
          if (howItem) {
            clicked = true;
            action = 'translate-menu';
          }
        }
        if (!clicked) {
          try {
            await page.keyboard.press('Escape');
          } catch {
                        
          }
        }
      }
    }
  }

  if (!clicked) {
    const warning = '期望显示译文，但页面上没有找到可点击的翻译入口（Translate post / 翻译帖子 按钮或更多菜单项）；截图可能仍是原文。';
    warnings.push(warning);
    return makeResult(snap0, 'translated', 'none', warning, false);
  }

  const waitMs = Math.min(config.translationWaitMs, remainingMs(deadline));
  const waited = await waitForSnapshot(page, state, (snap) => stateOf(snap).matchedTranslated, waitMs);
  const finalSnap = waited.snapshot || snap0;
  if (stateOf(finalSnap).matchedTranslated) return makeResult(finalSnap, 'translated', action, null, true);
  const where = action === 'translate-menu' ? '更多菜单里的“翻译帖子 / Translate post”' : '“翻译帖子 / Translate post”按钮';
  const warning = `已点击${where}，但等待时间内没有出现期望的译文（帖子可能不支持翻译、语言未被识别，或 X 界面已变化）；截图可能仍是原文。`;
  warnings.push(warning);
  return makeResult(finalSnap, 'translated', action, warning, false);
}

async function readLiked(page, state, expectLiked, deadline) {
  const read = async (fallback) => {
    try {
      const result = await callXpc(page, state, 'checkLiked');
      return result && typeof result === 'object' ? result : fallback;
    } catch (err) {
      if (looksLikeBrowserGone(err)) throw err;
      return fallback;
    }
  };
  let last = await read({ liked: null, source: 'error', label: null });
  if (!expectLiked) return last;
  const until = Date.now() + Math.min(LIKE_WAIT_MS, remainingMs(deadline));
  while (last.liked !== true && Date.now() < until) {
    await sleep(250);
    last = await read(last);
  }
  return last;
}

                                                                                                       
function computeClip(measured) {
  const rawX = Math.round(measured.rect.left + measured.scrollX - 8);
  const rawY = Math.round(measured.rect.top + measured.scrollY);
  const rawWidth = Math.round(measured.rect.width + 16);
  const actionBottom = Number.isFinite(measured.actionBottom) && measured.actionBottom > 0 ? measured.actionBottom : null;
  const rawHeight = Math.round(
    actionBottom === null
      ? measured.rect.height
      : Math.min(measured.rect.height, actionBottom + ACTION_BOTTOM_PADDING),
  );
  if (!(rawWidth >= 1) || !(rawHeight >= 1)) throw new JobError('article 的可见尺寸为 0，无法截图。');

  let x = Math.max(0, rawX);
  let y = Math.max(0, rawY);
  let width = rawWidth - (x - rawX);
  let height = rawHeight - (y - rawY);
  const docWidth = Math.max(1, Math.floor(Number(measured.docWidth) || 0));
  const docHeight = Math.max(1, Math.floor(Number(measured.docHeight) || 0));
  if (x + width > docWidth) width = Math.max(1, docWidth - x);
  if (y + height > docHeight) height = Math.max(1, docHeight - y);
  if (width < 1 || height < 1) throw new JobError('article 的截图区域超出页面文档范围，无法截图。');
  return { x, y, width, height };
}

function outputDims(clip, scale) {
  return { width: Math.round(clip.width * scale), height: Math.round(clip.height * scale) };
}

function describeScreenshotError(err, config) {
  if (err instanceof JobError) return err.message;
  if (err instanceof PathValidationError) return err.message;
  const raw = errorMessage(err);
  if (/^(?:启动浏览器失败|无法加载 playwright-core|profile 目录正被另一个进程使用)/.test(raw)) return raw;
  if (looksLikeBrowserGone(err)) {
    return 'Helper 的浏览器页面或浏览器已关闭/崩溃，本次截图失败；请重试（若反复出现，请查看 helper.log）。';
  }
  if (/Timeout/i.test(raw) && /screenshot/i.test(raw)) {
    return `生成截图像素超时（${config.pageTimeoutMs}ms），帖子可能过长或浏览器渲染过慢；请重试或把 scale 设为 1。`;
  }
  if (/Timeout/i.test(raw)) return `Helper 操作超时：${firstLine(raw, 200)}`;
  return `截图失败：${firstLine(raw, 300)}`;
}

   
                                                          
                                                                                
                                                                             
                               
   
export function createScreenshotJob({ config, browserManager, logger }) {
  return async function screenshotJob(body) {
    const warnings = [];
    const startedAt = Date.now();
    const deadline = startedAt + JOB_BUDGET_MS;
    let stage = '校验请求';
    let context = null;
    let page = null;
    let browserLease = false;

    try {
      let req;
      try {
        req = validateScreenshotRequest(body, config);
      } catch (err) {
        if (err instanceof PathValidationError) throw new JobError(err.message);
        throw err;
      }
      const state = { tweetId: req.tweetId, original: req.display.original, translated: req.display.translated || '' };

      stage = '启动浏览器';
      ensureTime(deadline, stage);
      context = await browserManager.acquire();
      browserLease = true;

      stage = '新建页面';
      page = await context.newPage();
      page.setDefaultTimeout(config.pageTimeoutMs);
      page.setDefaultNavigationTimeout(config.pageTimeoutMs);

      logger.info(
        `截图作业开始：tweetId=${req.tweetId}，期望显示=${req.display.expected || '(未指定)'}，scale=${req.scale}，expectLiked=${req.expectLiked}，目标=${req.folder}/${req.fileName}`,
      );

      stage = '打开帖子';
      await openAndFindArticle(page, state, req, config, deadline, warnings, logger);

      stage = '等待页面稳定';
      const settle0 = Math.max(0, Math.min(config.settleMs, remainingMs(deadline) - 10000));
      if (settle0 > 0) await sleep(settle0);
      if (isLoginUrl(page.url())) throw new JobError(LOGIN_REQUIRED_MESSAGE);

      stage = '匹配显示状态';
      ensureTime(deadline, stage);
      const displayState = await applyDisplayState(page, state, req.display.expected, config, warnings, deadline);
      logger.info(
        `显示状态：期望=${displayState.expected}，匹配=${displayState.matched}，动作=${displayState.action}${displayState.warning ? `，警告=${displayState.warning}` : ''}`,
      );

      stage = '隐藏翻译评分行';
      try {
        const rating = await callXpc(page, state, 'hideTranslationRating');
        const ratingHidden = rating && Number.isFinite(rating.hidden) ? rating.hidden : 0;
        if (ratingHidden) logger.info(`已隐藏翻译评分行：${ratingHidden} 行`);
      } catch (err) {
        if (looksLikeBrowserGone(err)) throw err;
        logger.warn(`隐藏翻译评分行失败（继续截图）：${errorMessage(err)}`);
        warnings.push('隐藏翻译评分行失败，截图可能包含翻译评价行。');
      }

      stage = '读取点赞状态';
      const like = await readLiked(page, state, req.expectLiked, deadline);
      const liked = typeof like.liked === 'boolean' ? like.liked : null;
      if (req.expectLiked && liked !== true) {
        warnings.push('期望 Helper 页面已显示“已赞”，但未能确认（可能点赞状态尚未同步，或 X 的点赞控件已变化）。本 Helper 不会点击点赞；点赞仍由扩展在当前页完成，截图不受影响。');
      }
      logger.info(`点赞状态：expectLiked=${req.expectLiked}，liked=${liked === null ? '未知' : liked}（来源：${like.source || 'unknown'}）`);

      stage = '展开轮播媒体';
      let galleryExpanded = 0;
      try {
        const gallery = await callXpc(page, state, 'expandGalleries');
        if (!gallery || !gallery.ok) throw new JobError('未能定位帖子 article，无法准备截图。');
        galleryExpanded = Number.isFinite(gallery.count) ? gallery.count : 0;
      } catch (err) {
        if (err instanceof JobError || looksLikeBrowserGone(err)) throw err;
        logger.warn(`展开轮播媒体时出错（继续截图）：${errorMessage(err)}`);
        warnings.push('展开轮播媒体时出错，截图可能只包含当前可见的图片。');
      }

      stage = '隐藏页面其余元素';
      const isolation = await callXpc(page, state, 'isolate');
      if (!isolation || !isolation.ok) throw new JobError('未能定位帖子 article，无法隐藏页面其余元素。');
      let hiddenOverlays = Number.isFinite(isolation.hidden) ? isolation.hidden : 0;

      stage = '调整视口';
      ensureTime(deadline, stage);
      await callXpc(page, state, 'scrollTop');
      const measure0 = await callXpc(page, state, 'measureClip');
      if (!measure0 || !measure0.ok) throw new JobError('未能读取 article 的位置，无法截图。');
      const baseWidth = config.viewport.width;
      const minHeight = config.viewport.height;
      let targetHeight = Math.min(VIEWPORT_HARD_MAX, Math.max(minHeight, Math.ceil(measure0.scrollY + measure0.rect.top + measure0.rect.height)));
      let viewport = page.viewportSize() || { width: baseWidth, height: minHeight };
      let viewportWarned = false;
      for (let pass = 0; pass < 3; pass += 1) {
        if (viewport.width === baseWidth && viewport.height === targetHeight) break;
        try {
          await page.setViewportSize({ width: baseWidth, height: targetHeight });
        } catch (err) {
          logger.warn(`设置视口 ${baseWidth}x${targetHeight} 失败：${errorMessage(err)}`);
          if (!viewportWarned) {
            warnings.push(`无法把 Helper 视口扩大（${firstLine(errorMessage(err), 100)}），将按当前视口继续截图。`);
            viewportWarned = true;
          }
          break;
        }
        viewport = page.viewportSize() || { width: baseWidth, height: targetHeight };
        await sleep(250);
        const m = await callXpc(page, state, 'measureClip');
        if (!m || !m.ok) break;
        const needed = Math.ceil(m.scrollY + m.rect.top + m.rect.height);
        const nextHeight = Math.min(VIEWPORT_HARD_MAX, Math.max(minHeight, needed));
        if (nextHeight <= targetHeight + 1) break;
        targetHeight = nextHeight;
      }
      logger.info(`截图视口：${viewport.width}x${viewport.height}（article 初始高度 ${Math.round(measure0.rect.height)} CSS px）`);

      stage = '加载图片';
      const perImageTimeout = Math.max(500, Math.min(IMAGE_LOAD_PER_IMAGE_MS, remainingMs(deadline) - 5000));
      try {
        await callXpc(page, state, 'loadImages', perImageTimeout);
      } catch (err) {
        if (looksLikeBrowserGone(err)) throw err;
        logger.warn(`滚动加载图片时出错（继续截图）：${errorMessage(err)}`);
      }
      await withTimeout(
        page.evaluate(() => (document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true)).catch(() => false),
        5000,
        false,
      );
      const settle = Math.max(0, Math.min(config.settleMs, remainingMs(deadline) - 5000));
      if (settle > 0) await sleep(settle);

                                                                             
      const imageDeadline = Date.now() + Math.min(IMAGE_PENDING_WAIT_MS, Math.max(0, remainingMs(deadline) - 3000));
      let imageState = null;
      try {
        imageState = await callXpc(page, state, 'imageStatus');
      } catch (err) {
        if (looksLikeBrowserGone(err)) throw err;
      }
      while (imageState && imageState.pending && imageState.pending.length && Date.now() < imageDeadline) {
        await sleep(200);
        try {
          imageState = await callXpc(page, state, 'imageStatus');
        } catch (err) {
          if (looksLikeBrowserGone(err)) throw err;
          break;
        }
      }
      if (imageState && imageState.pending && imageState.pending.length) {
        const pending = imageState.pending;
        const sample = pending.slice(0, 3).map((item) => item.src).filter(Boolean).join('、');
        warnings.push(`有 ${pending.length} 张图片在截图前未加载完成（complete && naturalWidth>0 不满足），可能显示为占位图${sample ? `：${sample}${pending.length > 3 ? ' 等' : ''}` : ''}。`);
      }

                                                                              
                                                                            
                                                                
      stage = '再次隔离页面';
      try {
        const isolationAgain = await callXpc(page, state, 'isolate');
        if (!isolationAgain || !isolationAgain.ok) {
          throw new JobError('截图前目标 article 已消失（可能页面重渲染或跳转），请重试。');
        }
        if (Number.isFinite(isolationAgain.hidden)) hiddenOverlays += isolationAgain.hidden;
      } catch (err) {
        if (err instanceof JobError || looksLikeBrowserGone(err)) throw err;
        logger.warn(`截图前再次隔离页面时出错（继续截图）：${errorMessage(err)}`);
        warnings.push('截图前再次隔离页面时出错，可能有页面其他元素进入截图。');
      }

      stage = '计算截图区域';
      ensureTime(deadline, stage, 2000);
      await callXpc(page, state, 'scrollTop');
      const measured = await callXpc(page, state, 'measureClip');
      if (!measured || !measured.ok) throw new JobError('未能读取 article 的位置，无法截图。');
      logger.info(
        measured.actionFound
          ? `截图裁剪：截到操作栏（爱心所在 group）下方 +${ACTION_BOTTOM_PADDING} CSS px（article 高 ${Math.round(measured.rect.height)} CSS px）`
          : `截图裁剪：未找到操作栏 group，回退为整个 article 高度 ${Math.round(measured.rect.height)} CSS px`,
      );
      const clip = computeClip(measured);

                                                                                          
      let chosenScale = req.scale === 2 ? 2 : 1;
      let outDims = outputDims(clip, chosenScale);
      if (outDims.width > config.maxDimension || outDims.height > config.maxDimension) {
        if (chosenScale === 2) {
          warnings.push(`按 2x 输出会得到 ${Math.round(clip.width * 2)}×${Math.round(clip.height * 2)} 像素，超过上限 ${config.maxDimension}px，已自动降为 1x。`);
          chosenScale = 1;
          outDims = outputDims(clip, chosenScale);
        }
        if (outDims.width > config.maxDimension || outDims.height > config.maxDimension) {
          throw new JobError(`截图尺寸 ${outDims.width}×${outDims.height} 像素超过上限 ${config.maxDimension}px，无法导出。请缩短帖子内容，或调大 config.json 的 maxDimension 后重试。`);
        }
      }

      stage = '截图';
      ensureTime(deadline, stage, 2000);
      const shotTimeout = Math.max(1000, Math.min(config.pageTimeoutMs, remainingMs(deadline)));
      const capture = (scale) => page.screenshot({
        clip,
        type: 'png',
        animations: 'disabled',
        caret: 'hide',
        scale: scale === 2 ? 'device' : 'css',
        timeout: shotTimeout,
      });

      let png = await capture(chosenScale);
      let pngSize = readPngSize(png);
      if (!pngSize) throw new JobError('浏览器返回的截图不是有效的 PNG 数据，未写入文件。');
      if ((pngSize.width > config.maxDimension || pngSize.height > config.maxDimension) && chosenScale === 2) {
        const old = pngSize;
        warnings.push(`2x 截图实际像素为 ${old.width}×${old.height}，超过上限 ${config.maxDimension}px，已自动降为 1x 重试。`);
        chosenScale = 1;
        png = await capture(1);
        pngSize = readPngSize(png);
        if (!pngSize) throw new JobError('浏览器返回的截图不是有效的 PNG 数据，未写入文件。');
      }
      if (pngSize.width > config.maxDimension || pngSize.height > config.maxDimension) {
        throw new JobError(`截图实际尺寸 ${pngSize.width}×${pngSize.height} 像素超过上限 ${config.maxDimension}px，已放弃保存。`);
      }
      const expectedDims = outputDims(clip, chosenScale);
      if (Math.abs(pngSize.width - expectedDims.width) > 2 || Math.abs(pngSize.height - expectedDims.height) > 2) {
        logger.warn(`截图实际像素 ${pngSize.width}x${pngSize.height} 与预期 ${expectedDims.width}x${expectedDims.height} 不一致（clip ${clip.width}x${clip.height} CSS px，scale=${chosenScale}，deviceScaleFactor=${config.deviceScaleFactor}）`);
      }

      stage = '写入文件';
      const absFolder = resolveInsideRoot(config.downloadRoot, req.folder);
      resolveInsideRoot(config.downloadRoot, `${req.folder}/${req.fileName}`);                                 
      let written;
      try {
        written = req.overwrite
          ? await replaceFileWithMode(absFolder, req.fileName, png)
          : await writeFileWithMode(absFolder, req.fileName, png, { mode: 'uniquify' });
      } catch (err) {
        if (err instanceof PathValidationError) throw new JobError(err.message);
        throw new JobError(`写入截图文件失败：${friendlyFsError(err)}`);
      }
      const relativePath = `${req.folder}/${written.basename}`;

      stage = '收尾';
      let pageUrl = '';
      try {
        pageUrl = page.url();
      } catch {
        pageUrl = '';
      }
      let loggedIn = false;
      try {
        loggedIn = await detectLoggedIn(context, page);
      } catch {
        loggedIn = false;
      }
      if (!loggedIn) {
        warnings.push('Helper 使用的 X profile 当前未登录（或登录已失效），截图仅包含公开可见内容。如截图与当前页不一致，请停止 Helper 后运行 helper/login.cmd 重新登录。');
      }

      const finalViewport = page.viewportSize() || viewport;
      const result = {
        ok: true,
        file: written.basename,
        relativePath,
        width: pngSize.width,
        height: pngSize.height,
        scale: chosenScale,
        bytes: png.length,
        tiles: 1,
        viewport: { width: finalViewport.width, height: finalViewport.height },
        slices: [{ top: 0, bottom: clip.height }],
        tileOverlap: 0,
        hiddenOverlays,
        source: 'helper',
        pageUrl,
        loggedIn,
        displayState,
        expectLiked: req.expectLiked,
        liked,
        galleryExpanded,
        warnings,
      };
      logger.info(
        `截图成功：${relativePath}（${pngSize.width}x${pngSize.height}px，scale=${chosenScale}，${png.length} 字节，视口 ${finalViewport.width}x${finalViewport.height}，隐藏元素 ${hiddenOverlays}，轮播展开 ${galleryExpanded}，display.matched=${displayState.matched}，liked=${liked === null ? '未知' : liked}，warnings=${warnings.length}，用时 ${Date.now() - startedAt}ms）`,
      );
      return result;
    } catch (err) {
      const message = describeScreenshotError(err, config);
      let gone = looksLikeBrowserGone(err);
      if (!gone && context) {
        try {
          gone = !browserManager.isUsable(context);
        } catch {
          gone = true;
        }
      }
      if (gone) await browserManager.invalidate(message).catch(() => {});
      const stack = !(err instanceof JobError) && err && err.stack ? `\n${err.stack}` : '';
      logger.error(`截图作业失败（阶段：${stage}）：${message}${stack}`);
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

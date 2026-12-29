   
                                         
  
                                                                       
                                                                              
                                                                                 
   
import fs from 'node:fs';
import path from 'node:path';
import { HELPER_DIR } from './config.mjs';
import { errorMessage, firstLine, isLoginUrl, sleep } from './util.mjs';

const PROFILE_LOCK_RE = /ProcessSingleton|SingletonLock|profile.*(?:in use|already in use)|user data directory is already in use|正在使用|已被占用/i;
                                                                              
                                                                          
                                                                
const RETRYABLE_LAUNCH_RE = /is not found|Executable doesn't exist|ENOENT|Failed to launch|Process failed to launch|Target page, context or browser has been closed|browser has been closed|Browser has been closed/i;

let chromiumModule = null;

async function getChromium() {
  if (chromiumModule) return chromiumModule;
  try {
    const mod = await import('playwright-core');
    if (!mod || !mod.chromium) throw new Error('模块未导出 chromium');
    chromiumModule = mod.chromium;
    return chromiumModule;
  } catch (err) {
    throw new Error(`无法加载 playwright-core：请在 helper 目录运行 pnpm install 安装依赖。原始错误：${errorMessage(err)}`);
  }
}

function existingFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function edgeCandidates(env) {
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = env.LOCALAPPDATA || '';
  return [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    local ? path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
  ].filter(Boolean);
}

function chromeCandidates(env) {
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = env.LOCALAPPDATA || '';
  return [
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local ? path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
  ].filter(Boolean);
}

function projectChromeCandidate() {
                                                                                  
                                                                                  
  return path.resolve(HELPER_DIR, '..', 'test', 'browsers', 'chrome-win64', 'chrome.exe');
}

   
                                                                               
                                                                               
                                                               
   
export function buildLaunchPlans(config) {
  const plans = [];
  if (config.browser === 'msedge' || config.browser === 'chrome') {
    const label = config.browser === 'msedge' ? 'Microsoft Edge' : 'Google Chrome';
    plans.push({ label: `${label}（channel: ${config.browser}）`, channel: config.browser });
    const candidates = config.browser === 'msedge' ? edgeCandidates(process.env) : chromeCandidates(process.env);
    for (const exe of candidates) {
      if (existingFile(exe)) plans.push({ label: `${label}（${exe}）`, executablePath: exe });
    }
    if (process.platform === 'win32') {
      const testExe = projectChromeCandidate();
      if (existingFile(testExe)) plans.push({ label: `项目内 Chrome（${testExe}）`, executablePath: testExe });
    }
  } else {
    plans.push({ label: config.browser, executablePath: config.browser });
  }
  return plans;
}

function buildOptions(config, plan, headless) {
  const options = {
    headless,
    viewport: { width: config.viewport.width, height: config.viewport.height },
    deviceScaleFactor: 2,
    locale: 'zh-CN',
    userAgent: config.userAgent,
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      '--force-color-profile=srgb',
      '--hide-scrollbars',
    ],
    timeout: Math.max(60000, config.pageTimeoutMs + 30000),
  };
  if (config.dohServer) {
    options.args.push('--dns-over-https-mode=secure', `--dns-over-https-server=${config.dohServer}`);
  }
  if (plan.channel) options.channel = plan.channel;
  else options.executablePath = plan.executablePath;
  return options;
}

   
                                                                         
                                                                           
   
export async function launchContext(config, { headless = config.headless, onRetry = null } = {}) {
  const chromium = await getChromium();
  const plans = buildLaunchPlans(config);
  const failures = [];
  let sawProfileLock = false;

  for (let i = 0; i < plans.length; i += 1) {
    const plan = plans[i];
    try {
      const context = await chromium.launchPersistentContext(config.profileDir, buildOptions(config, plan, headless));
      return { context, plan };
    } catch (err) {
      const message = errorMessage(err);
      failures.push(`${plan.label} → ${firstLine(message, 320)}`);
      if (PROFILE_LOCK_RE.test(message)) {
        sawProfileLock = true;
        break;
      }
      if (!RETRYABLE_LAUNCH_RE.test(message)) break;
      if (i < plans.length - 1) {
        if (typeof onRetry === 'function') {
          onRetry(`使用 ${plan.label} 启动浏览器失败：${firstLine(message, 160)}；尝试下一个候选…`);
        }
        await sleep(400);
      }
    }
  }

  const lines = ['启动浏览器失败。'];
  if (sawProfileLock) {
    lines.push(
      `profile 目录正被另一个进程使用：${config.profileDir}`,
      '请先停止正在运行的 Helper 或登录窗口；同一个 profile 不能被两个进程同时使用。',
    );
  }
  lines.push('已尝试：');
  for (const failure of failures) lines.push(`  - ${failure}`);
  lines.push(
    `如果刚才打开了 login 窗口或另一个 Helper，请先关闭它们；同一个 profile 不能被两个进程同时使用（${config.profileDir}）。`,
  );
  lines.push(
    '请确认已安装 Microsoft Edge 或 Google Chrome；也可以在 helper/config.json 中把 browser 设为浏览器可执行文件的完整路径（例如 "C:\\\\Program Files (x86)\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe"）。',
  );
  throw new Error(lines.join('\n'));
}

                                                                               
export async function hasAuthCookie(context) {
  try {
    const cookies = await context.cookies();
    return cookies.some((cookie) => {
      if (!cookie || cookie.name !== 'auth_token' || typeof cookie.value !== 'string' || !cookie.value) return false;
      const domain = String(cookie.domain || '').toLowerCase();
      return domain.includes('x.com') || domain.includes('twitter.com');
    });
  } catch {
    return false;
  }
}

                                                                                             
export async function detectLoggedIn(context, page) {
  let currentUrl = '';
  try {
    currentUrl = page ? page.url() : '';
  } catch {
    currentUrl = '';
  }
  if (isLoginUrl(currentUrl)) return false;
  if (await hasAuthCookie(context)) return true;
  if (!page) return false;
  try {
    return await page.evaluate(() => Boolean(document.querySelector(
      '[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="AppTabBar_Profile_Link"], a[data-testid="AppTabBar_Profile_Link"]',
    )));
  } catch {
    return false;
  }
}

                                                                            
export function profileExists(profileDir) {
  try {
    return fs.statSync(profileDir).isDirectory() && fs.readdirSync(profileDir).length > 0;
  } catch {
    return false;
  }
}

   
                                                                          
                                                                                
                                 
   
export function createBrowserManager(config, logger) {
  let context = null;
  let starting = null;
  let shuttingDown = false;
  let activeUsers = 0;
  let idleTimer = null;

  function idleMs() {
    const minutes = Number(config.browserIdleMinutes);
    return Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes * 60000) : 0;
  }

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleClose() {
    clearIdleTimer();
    const ms = idleMs();
    if (shuttingDown || activeUsers > 0 || !context || ms <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (shuttingDown || activeUsers > 0 || !context) return;
      const current = context;
      context = null;
      logger.info(`浏览器空闲超过 ${Math.round(ms / 60000)} 分钟，已自动关闭以释放内存；下次截图/取图/媒体作业会重新启动浏览器。`);
      Promise.resolve(current.close()).catch(() => {});
    }, ms);
    if (typeof idleTimer.unref === 'function') idleTimer.unref();
  }

  function isUsable(ctx) {
    if (!ctx || ctx !== context) return false;
    try {
      const browser = typeof ctx.browser === 'function' ? ctx.browser() : null;
      if (browser && typeof browser.isConnected === 'function' && !browser.isConnected()) return false;
      ctx.pages();
      return true;
    } catch {
      return false;
    }
  }

  async function getContext() {
    clearIdleTimer();
    if (isUsable(context)) return context;
    if (starting) return starting;
    starting = (async () => {
      try {
        if (context) {
          const stale = context;
          context = null;
          try {
            await stale.close();
          } catch {
                              
          }
        }
        const { context: ctx, plan } = await launchContext(config, {
          headless: config.headless,
          onRetry: (message) => logger.warn(message),
        });
        context = ctx;
        try {
          ctx.setDefaultTimeout(config.pageTimeoutMs);
          ctx.setDefaultNavigationTimeout(config.pageTimeoutMs);
        } catch {
                        
        }
        ctx.once('close', () => {
          if (context === ctx) {
            context = null;
            clearIdleTimer();
            if (!shuttingDown) logger.warn('浏览器上下文已关闭；下次截图/取图/媒体作业将重新启动浏览器。');
          }
        });
        logger.info(
          `浏览器已启动：${plan.label}（headless=${config.headless}，viewport=${config.viewport.width}x${config.viewport.height}，profile=${config.profileDir}）`,
        );
        return ctx;
      } finally {
        starting = null;
      }
    })();
    return starting;
  }

  async function invalidate(reason) {
    clearIdleTimer();
    const current = context;
    context = null;
    if (!current) return;
    try {
      await current.close();
    } catch {
                        
    }
    if (reason) logger.warn(`浏览器上下文已失效，下次作业会重新启动：${firstLine(reason, 240)}`);
  }

  async function close() {
    shuttingDown = true;
    clearIdleTimer();
    if (starting) {
      try {
        await starting;
      } catch {
                           
      }
    }
    const current = context;
    context = null;
    if (current) {
      try {
        await current.close();
      } catch {
                          
      }
    }
  }

     
                                                                               
                                                                               
     
  async function acquire() {
    activeUsers += 1;
    clearIdleTimer();
    try {
      return await getContext();
    } catch (err) {
      activeUsers = Math.max(0, activeUsers - 1);
      if (activeUsers === 0) scheduleIdleClose();
      throw err;
    }
  }

  function release() {
    activeUsers = Math.max(0, activeUsers - 1);
    if (activeUsers === 0) scheduleIdleClose();
  }

  return { getContext, acquire, release, isUsable, invalidate, close };
}

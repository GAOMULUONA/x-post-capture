                   
   
                           
  
                                     
  
                                                     
                                                    
                                                   
               
   
import readline from 'node:readline';
import { loadConfig, formatConfigError } from './lib/config.mjs';
import { launchContext, hasAuthCookie } from './lib/browser.mjs';
import { errorMessage, firstLine, sleep } from './lib/util.mjs';

async function main() {
  let config;
  try {
    config = loadConfig({ argv: process.argv.slice(2), env: process.env });
  } catch (err) {
    console.error(`\n[登录] 加载配置失败：\n${formatConfigError(err)}\n`);
    process.exitCode = 1;
    return;
  }

  console.log('');
  console.log('X 帖子收藏助手 · Helper 登录');
  console.log(`配置文件：${config.configPath}`);
  console.log(`Profile：${config.profileDir}`);
  console.log('注意：登录前请先停止正在运行的 Helper；同一个 profile 不能被两个进程同时使用。');
  console.log('      如果你正在使用 start-helper.cmd 启动的窗口，请切到该窗口按 Ctrl+C 停止它。');
  console.log('');

  let context = null;
  let rl = null;
  let interrupted = false;
  let resolveClosed = null;
  const closedPromise = new Promise((resolve) => {
    resolveClosed = resolve;
  });

  const onSigint = () => {
    interrupted = true;
    try {
      if (rl) rl.close();
    } catch {
                  
    }
    if (resolveClosed) resolveClosed('sigint');
    const ctx = context;
    if (ctx) {
      ctx.close().catch(() => {}).finally(() => process.exit(130));
    } else {
      process.exit(130);
    }
  };
  process.once('SIGINT', onSigint);

  let plan = null;
  try {
    const launched = await launchContext(config, {
      headless: false,
      onRetry: (message) => console.warn(`[登录] ${message}`),
    });
    context = launched.context;
    plan = launched.plan;
  } catch (err) {
    process.removeListener('SIGINT', onSigint);
    const message = errorMessage(err);
    console.error(`\n[登录] ${message}\n`);
    if (/profile|另一个进程|in use|Singleton/i.test(message)) {
      console.error('请先停止正在运行的 Helper（在其窗口按 Ctrl+C），再重新运行 login.cmd。\n');
    }
    process.exitCode = 1;
    return;
  }
  if (interrupted) return;

  let browserClosed = false;
  context.once('close', () => {
    browserClosed = true;
    if (resolveClosed) resolveClosed('closed');
  });

  console.log(`已启动浏览器：${plan.label}（headless=false）`);
  console.log('请在打开的浏览器窗口中登录 X（输入账号密码，并完成可能出现的验证码/二次验证）。');

  let page = null;
  try {
    page = context.pages()[0] || await context.newPage();
  } catch {
    page = null;
  }
  if (page) {
    try {
      await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: config.pageTimeoutMs });
    } catch (err) {
      if (interrupted) return;
      console.warn(`\n打开 https://x.com/home 失败或超时：${firstLine(errorMessage(err), 160)}`);
      console.warn('请直接在打开的浏览器窗口中访问 https://x.com 并完成登录。');
    }
  } else {
    console.warn('未能创建初始页面，请直接在打开的浏览器窗口中访问 https://x.com 并完成登录。');
  }
  if (interrupted) return;

  let outcome = 'closed';
  if (!browserClosed) {
    rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    console.log('');
    console.log('请在打开的窗口登录 X，完成后回到终端按 Enter');
    const answer = new Promise((resolve) => {
      rl.question('登录完成后回到这里按 Enter：', () => resolve('enter'));
    });
    outcome = await Promise.race([answer, closedPromise]);
  }

  process.removeListener('SIGINT', onSigint);
  try {
    if (rl) rl.close();
  } catch {
                
  }
  if (interrupted || outcome === 'sigint') return;                                             

  if (browserClosed || outcome === 'closed') {
    console.log('\n浏览器窗口已关闭，登录流程结束。若尚未登录成功，请重新运行 login.cmd。');
    return;
  }

                                                                  
  console.log('');
  console.log('正在保存登录状态…');
  await sleep(1000);
  let loggedIn = false;
  try {
    loggedIn = await hasAuthCookie(context);
  } catch {
    loggedIn = false;
  }
  if (loggedIn) {
    console.log('已检测到 X 登录 Cookie（auth_token），登录状态应已保存到 profile。');
  } else {
    console.log('未检测到 X 登录 Cookie（auth_token）：可能尚未完成登录，或登录流程还在进行中。');
    console.log('如果 Helper 之后仍提示需要登录，请重新运行 login.cmd 并确认已在窗口中登录成功。');
  }
  try {
    await context.close();
  } catch {
                
  }
  console.log('已关闭登录浏览器。现在可以运行 start-helper.cmd 启动 Helper。');
}

main().catch((err) => {
  console.error(`[登录] 意外错误：${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});

                   
   
                                        
  
                                      
  
                                                                                  
                                                                                   
                                                                     
                                                                             
                                                                              
                                                                               
                                                                               
                                                                       
                               
   
import fs from 'node:fs';
import path from 'node:path';
import {
  loadConfig,
  formatConfigError,
  readPackageVersion,
} from './lib/config.mjs';
import { createLogger } from './lib/logger.mjs';
import { createSerialQueue, createHelperServer } from './lib/http.mjs';
import { createBrowserManager, profileExists } from './lib/browser.mjs';
import { createScreenshotJob } from './lib/screenshot.mjs';
import { createImagesJob } from './lib/images.mjs';
import { createMediaJob } from './lib/media.mjs';
import { createHlsJob } from './lib/hls.mjs';
import { createGifJob } from './lib/gif.mjs';
import { createZipJob } from './lib/zip.mjs';
import { createInspectJob } from './lib/inspect.mjs';
import { createWriteJob } from './lib/write.mjs';
import { getFfmpegStatus, describeFfmpegSource } from './lib/ffmpeg.mjs';
import { createFolderPicker } from './lib/folder-picker.mjs';
import { errorMessage, sleep } from './lib/util.mjs';

const HELPER_NAME = 'x-post-capture-helper';

async function main() {
  let config;
  try {
    config = loadConfig({ argv: process.argv.slice(2), env: process.env });
  } catch (err) {
    console.error(`[${HELPER_NAME}] 启动失败：配置有误。\n${formatConfigError(err)}`);
    process.exitCode = 1;
    return;
  }

  const version = readPackageVersion();
  const logger = createLogger({ logFile: config.logFile });
  for (const warning of config.warnings) logger.warn(warning);

                                                                                
                                                                               
  try {
    let stat = null;
    try {
      stat = fs.statSync(config.downloadRoot);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
    if (stat && !stat.isDirectory()) throw new Error('该路径不是文件夹');
    if (!stat) {
      fs.mkdirSync(config.downloadRoot, { recursive: true });
      logger.info(`已创建 downloadRoot：${config.downloadRoot}`);
    }
    fs.accessSync(config.downloadRoot, fs.constants.W_OK);
  } catch (err) {
    logger.error(
      `启动失败：无法使用 downloadRoot（${config.downloadRoot}）：${errorMessage(err)}。`
      + '请修改 helper/config.json 中的 downloadRoot 为一个已存在或可创建的文件夹（例如 "D:\\\\"），然后重新启动 Helper。',
    );
    process.exitCode = 1;
    return;
  }

  const browserManager = createBrowserManager(config, logger);
  const queue = createSerialQueue();
  const ffmpegStatus = getFfmpegStatus(config);
  const folderPicker = createFolderPicker({ config, logger });
  const handlers = {
    chooseFolder: folderPicker.choose,
    screenshot: createScreenshotJob({ config, browserManager, logger }),
    images: createImagesJob({ config, browserManager, logger }),
    media: createMediaJob({ config, browserManager, logger }),
    hls: createHlsJob({ config, browserManager, logger }),
    gif: createGifJob({ config, logger }),
    zip: createZipJob({ config, logger }),
    inspect: createInspectJob({ config, logger }),
    write: createWriteJob({ config, logger }),
  };

  const getPing = () => ({
    ok: true,
    name: HELPER_NAME,
    version,
    downloadRoot: config.downloadRoot,
    browser: config.browser,
    headless: config.headless,
    profileDir: config.profileDir,
    profileExists: profileExists(config.profileDir),
    queueDepth: queue.depth,
    ffmpeg: getFfmpegStatus(config),
  });

  const server = createHelperServer({ config, queue, handlers, logger, getPing });

  try {
    await new Promise((resolve, reject) => {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(config.port, '127.0.0.1');
    });
  } catch (err) {
    let hint;
    if (err && err.code === 'EADDRINUSE') {
      hint = `端口 ${config.port} 已被占用：可能已经有一个 Helper 在运行。请关闭占用该端口的程序，或修改 helper/config.json 中的 port 后重试。`;
    } else if (err && err.code === 'EACCES') {
      hint = `没有权限监听端口 ${config.port}，请改用大于 1024 的端口。`;
    } else {
      hint = `无法监听 127.0.0.1:${config.port}：${errorMessage(err)}`;
    }
    logger.error(`启动失败：${hint}`);
    process.exitCode = 1;
    await browserManager.close().catch(() => {});
    return;
  }

                                                  
  const url = `http://127.0.0.1:${config.port}`;
  const hasProfile = profileExists(config.profileDir);
  const rootExample = path.join(config.downloadRoot, 'X-Post-Captures');
  logger.info(`X 帖子收藏助手 · 本地 Helper v${version}`);
  logger.info(`监听地址：${url}（仅本机回环，不对外网开放）`);
  logger.info(`配置文件：${config.configPath}`);
  logger.info(`下载根目录：${config.downloadRoot}（扩展传来的 folder 会拼在它后面，例如 X-Post-Captures/… → ${rootExample}\\…）`);
  logger.info('保存根目录可在扩展弹窗点「选择文件夹…」修改：由 Helper 弹出系统文件夹框，写入 config.json 并即时生效（无需重启 Helper；对之后的收藏生效）。');
  logger.info(`浏览器：${config.browser}（headless=${config.headless}，首次截图/取图/媒体/HLS 合并时才启动）`);
  logger.info(`浏览器空闲自动关闭：${config.browserIdleMinutes > 0 ? `${config.browserIdleMinutes} 分钟` : '已禁用（browserIdleMinutes=0）'}`);
  logger.info(`Profile 目录：${config.profileDir}（${hasProfile ? '已存在；请确认已登录 X' : '尚不存在；请先停止 Helper 并运行 login.cmd 登录 X'}）`);
  logger.info(`日志文件：${config.logFile || '（未启用文件日志，仅输出到控制台）'}`);
  logger.info(`访问令牌：${config.token ? '已设置（扩展里的 Helper Token 必须与 config.json 一致）' : '未设置（仍有仅本机监听、Host 与 Origin 校验防护）'}`);
  if (ffmpegStatus.available) {
    logger.info(`GIF 转码 / HLS 合并：ffmpeg 可用（来源：${describeFfmpegSource(ffmpegStatus.source)}；/gif 不启动浏览器，/hls 需要浏览器下载分片）`);
  } else {
    logger.warn(`GIF 转码 / HLS 合并暂不可用：${ffmpegStatus.error}（截图、原图、视频 MP4 保存不受影响）`);
  }
  logger.info('Helper 已就绪。按 Ctrl+C 停止；需要重新登录时请先停止 Helper，再运行 login.cmd。');

  let stopping = false;
  async function shutdown(reason) {
    if (stopping) return;
    stopping = true;
    logger.info(`收到 ${reason}，正在停止 Helper…`);
    try {
      server.close();
    } catch {
                  
    }
                                                                            
    await Promise.race([queue.drain(), sleep(8000)]);
    await browserManager.close().catch(() => {});
    logger.info('Helper 已停止。profile 已释放，现在可以运行 login.cmd 重新登录。');
    process.exit(0);
  }

  process.on('SIGINT', () => {
    shutdown('SIGINT').catch(() => process.exit(0));
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM').catch(() => process.exit(0));
  });
  if (process.platform === 'win32') {
    process.on('SIGBREAK', () => {
      shutdown('SIGBREAK').catch(() => process.exit(0));
    });
  }
  process.on('unhandledRejection', (reason) => {
    logger.error(`未处理的 Promise 拒绝：${reason && reason.stack ? reason.stack : String(reason)}`);
  });
  process.on('uncaughtException', (err) => {
    logger.error(`未捕获异常：${err && err.stack ? err.stack : String(err)}`);
    setTimeout(() => process.exit(1), 3000);
    browserManager.close().catch(() => {}).finally(() => process.exit(1));
  });
}

main().catch((err) => {
  console.error(`[${HELPER_NAME}] 启动失败：${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});

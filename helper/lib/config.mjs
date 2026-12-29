   
                                
  
                    
                                                                                   
                                                                         
                                                                            
                                                                             
                                             
   
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPlainObject } from './util.mjs';

export const HELPER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_CONFIG_PATH = path.join(HELPER_DIR, 'config.json');

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

export const DEFAULTS = Object.freeze({
  host: '127.0.0.1',
  port: 18777,
  token: '',
  downloadRoot: '',
  profileDir: 'profile',
  browser: 'msedge',
  headless: true,
                                                                                
                                                                             
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
                                                                           
                                                                        
  dohServer: 'https://cloudflare-dns.com/dns-query',
  viewport: Object.freeze({ width: 1400, height: 1000 }),
  deviceScaleFactor: 2,
  maxDimension: 16000,
  settleMs: 600,
  browserIdleMinutes: 5,
  pageTimeoutMs: 60000,
  translationWaitMs: 6000,
  logFile: 'helper.log',
                                                                          
                                                                   
  ffmpegPath: '',
});

                                                                                 
export function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(HELPER_DIR, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) return pkg.version.trim();
  } catch {
                                           
  }
  return '1.0.0';
}

export function resolveConfigPath({ argv = [], env = process.env } = {}) {
  let fromArg = null;
  const args = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] == null ? '' : args[i]);
    if (arg === '--config') {
      const next = args[i + 1];
      if (next == null || String(next).startsWith('--')) {
        throw new ConfigError('参数 --config 后面缺少配置文件路径。用法：node server.mjs --config <path>');
      }
      fromArg = String(next);
      i += 1;
    } else if (arg.startsWith('--config=')) {
      const value = arg.slice('--config='.length);
      if (!value) throw new ConfigError('参数 --config= 后面缺少配置文件路径。');
      fromArg = value;
    }
  }
  const fromEnv = typeof env.XPC_HELPER_CONFIG === 'string' ? env.XPC_HELPER_CONFIG.trim() : '';
  const raw = fromArg || fromEnv || DEFAULT_CONFIG_PATH;
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(process.cwd(), raw);
}

function missingConfigMessage(configPath) {
  return [
    `找不到配置文件：${configPath}`,
    '请把 helper/config.example.json 复制为 helper/config.json，并按需修改 downloadRoot（下载根目录，例如 "D:\\\\"）。',
    '也可以用 --config <路径> 或环境变量 XPC_HELPER_CONFIG 指定其他配置文件。',
  ].join('\n');
}

function intField(name, value, min, max, source = '配置项') {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ConfigError(`${source} ${name} 必须是 ${min}–${max} 之间的整数（当前：${JSON.stringify(value)}）。`);
  }
  return n;
}

function stringField(name, value, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') {
    throw new ConfigError(`配置项 ${name} 必须是字符串（当前：${JSON.stringify(value)}）。`);
  }
  if (!allowEmpty && !value.trim()) {
    throw new ConfigError(`配置项 ${name} 不能为空。`);
  }
  return value;
}

   
                                                                        
                                                                               
                                 
   
export function loadConfig({ argv = [], env = process.env } = {}) {
  const configPath = resolveConfigPath({ argv, env });
  if (!fs.existsSync(configPath)) throw new ConfigError(missingConfigMessage(configPath));

  let text;
  try {
    text = fs.readFileSync(configPath, 'utf8');
  } catch (err) {
    throw new ConfigError(`无法读取配置文件：${configPath}\n${err && err.message ? err.message : err}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new ConfigError([
      `配置文件不是有效的 JSON：${configPath}`,
      err && err.message ? err.message : String(err),
      '请对照 helper/config.example.json 检查引号、逗号与反斜杠转义（Windows 路径写成 "D:\\\\"）。',
    ].join('\n'));
  }
  if (!isPlainObject(parsed)) {
    throw new ConfigError(`配置文件的最外层必须是 JSON 对象：${configPath}`);
  }

  const warnings = [];

                                         
  const host = parsed.host === undefined ? DEFAULTS.host : stringField('host', parsed.host);
  if (host.trim() !== '127.0.0.1') {
    throw new ConfigError('配置项 host 只能是 "127.0.0.1"：Helper 只监听本机回环地址，不允许绑定到其他网卡或公网地址。');
  }

                          
  let port = intField('port', parsed.port === undefined ? DEFAULTS.port : parsed.port, 1, 65535);
  if (env.XPC_HELPER_PORT !== undefined && String(env.XPC_HELPER_PORT).trim() !== '') {
    port = intField('XPC_HELPER_PORT', Number(String(env.XPC_HELPER_PORT).trim()), 1, 65535, '环境变量');
  }

                                                  
  let token = parsed.token === undefined ? DEFAULTS.token : stringField('token', parsed.token, { allowEmpty: true });
  if (env.XPC_HELPER_TOKEN !== undefined) token = String(env.XPC_HELPER_TOKEN);

                                  
  const rootOverride = env.XPC_HELPER_ROOT !== undefined ? String(env.XPC_HELPER_ROOT).trim() : '';
  const rawRoot = rootOverride || (parsed.downloadRoot === undefined ? '' : parsed.downloadRoot);
  if (typeof rawRoot !== 'string' || !rawRoot.trim()) {
    throw new ConfigError([
      '配置缺少 downloadRoot（下载根目录）。',
      '请在 helper/config.json 中把它设为绝对路径，例如 "D:\\\\"（则扩展传来的 X-Post-Captures/... 会写到 D:\\X-Post-Captures\\...）。',
      '也可以设置环境变量 XPC_HELPER_ROOT 临时覆盖。',
    ].join('\n'));
  }
  const downloadRoot = path.resolve(HELPER_DIR, rawRoot.trim());
  try {
    if (fs.existsSync(downloadRoot) && !fs.statSync(downloadRoot).isDirectory()) {
      throw new ConfigError(`downloadRoot 指向的不是目录：${downloadRoot}\n请把它改成一个文件夹路径。`);
    }
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    throw new ConfigError(`无法检查 downloadRoot：${downloadRoot}\n${err && err.message ? err.message : err}`);
  }

                                                               
  const rawProfile = parsed.profileDir === undefined ? DEFAULTS.profileDir : stringField('profileDir', parsed.profileDir);
  const profileDir = path.resolve(HELPER_DIR, rawProfile.trim());
  try {
    if (fs.existsSync(profileDir) && !fs.statSync(profileDir).isDirectory()) {
      throw new ConfigError(`profileDir 指向的不是目录：${profileDir}`);
    }
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    throw new ConfigError(`无法检查 profileDir：${profileDir}\n${err && err.message ? err.message : err}`);
  }

                                                         
  let browser = parsed.browser === undefined ? DEFAULTS.browser : stringField('browser', parsed.browser).trim();
  const pathLike = /[\\/]/.test(browser) || /\.exe$/i.test(browser) || /^[A-Za-z]:/.test(browser);
  if (browser === 'msedge' || browser === 'chrome') {
                                                                             
  } else if (pathLike) {
    browser = path.resolve(HELPER_DIR, browser);
    let exists = false;
    try {
      exists = fs.statSync(browser).isFile();
    } catch {
      exists = false;
    }
    if (!exists) {
      throw new ConfigError(`配置项 browser 指定的浏览器可执行文件不存在：${browser}\n请检查路径，或把 browser 改为 "msedge" 或 "chrome"。`);
    }
  } else {
    throw new ConfigError(`配置项 browser 只能是 "msedge"、"chrome"，或浏览器可执行文件的完整路径（当前：${JSON.stringify(browser)}）。`);
  }

             
  let headless = DEFAULTS.headless;
  if (parsed.headless !== undefined) {
    if (typeof parsed.headless !== 'boolean') {
      throw new ConfigError(`配置项 headless 必须是 JSON 布尔值 true 或 false（当前：${JSON.stringify(parsed.headless)}）。`);
    }
    headless = parsed.headless;
  }

                                                                          
                                                           
  let userAgent = parsed.userAgent === undefined ? DEFAULTS.userAgent : stringField('userAgent', parsed.userAgent).trim();
  if (!userAgent) throw new ConfigError('配置项 userAgent 不能为空；可以删除该项以使用默认值。');
  if (userAgent.length > 512) throw new ConfigError('配置项 userAgent 过长（上限 512 字符）。');
  let dohServer = parsed.dohServer === undefined ? DEFAULTS.dohServer : stringField('dohServer', parsed.dohServer, { allowEmpty: true }).trim();
  if (dohServer && !/^https:\/\/[^\s]+$/i.test(dohServer)) {
    throw new ConfigError('配置项 dohServer 必须是 https:// 开头的 DoH URL，或设为空字符串 "" 以禁用。');
  }

             
  const rawViewport = parsed.viewport === undefined ? DEFAULTS.viewport : parsed.viewport;
  if (!isPlainObject(rawViewport)) {
    throw new ConfigError('配置项 viewport 必须是形如 { "width": 1400, "height": 1000 } 的对象。');
  }
  const viewport = {
    width: intField('viewport.width', rawViewport.width === undefined ? DEFAULTS.viewport.width : rawViewport.width, 200, 10000),
    height: intField('viewport.height', rawViewport.height === undefined ? DEFAULTS.viewport.height : rawViewport.height, 200, 20000),
  };

                                                                                         
  const rawDpr = parsed.deviceScaleFactor === undefined ? DEFAULTS.deviceScaleFactor : parsed.deviceScaleFactor;
  let deviceScaleFactor = 2;
  if (rawDpr !== 2) {
    warnings.push(`deviceScaleFactor 固定为 2（已忽略配置值 ${JSON.stringify(rawDpr)}）：DPR 必须为 2，2x 截图的像素比例才可靠。`);
  }

  const maxDimension = intField('maxDimension', parsed.maxDimension === undefined ? DEFAULTS.maxDimension : parsed.maxDimension, 256, 65535);
  const settleMs = intField('settleMs', parsed.settleMs === undefined ? DEFAULTS.settleMs : parsed.settleMs, 0, 120000);
  const browserIdleMinutes = intField('browserIdleMinutes', parsed.browserIdleMinutes === undefined ? DEFAULTS.browserIdleMinutes : parsed.browserIdleMinutes, 0, 1440);
  const pageTimeoutMs = intField('pageTimeoutMs', parsed.pageTimeoutMs === undefined ? DEFAULTS.pageTimeoutMs : parsed.pageTimeoutMs, 1000, 600000);
  const translationWaitMs = intField('translationWaitMs', parsed.translationWaitMs === undefined ? DEFAULTS.translationWaitMs : parsed.translationWaitMs, 0, 60000);

                                                                              
  let logFile = null;
  if (parsed.logFile !== undefined) {
    logFile = stringField('logFile', parsed.logFile, { allowEmpty: true }).trim();
  } else {
    logFile = DEFAULTS.logFile;
  }
  if (logFile) {
    logFile = path.resolve(HELPER_DIR, logFile);
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).isDirectory()) {
        throw new ConfigError(`logFile 指向的是一个目录，不是文件：${logFile}`);
      }
    } catch (err) {
      if (err instanceof ConfigError) throw err;
      throw new ConfigError(`无法检查 logFile：${logFile}\n${err && err.message ? err.message : err}`);
    }
  }

                                                                         
                                                                                
                                                                                
  let ffmpegPath = '';
  if (parsed.ffmpegPath !== undefined) {
    ffmpegPath = stringField('ffmpegPath', parsed.ffmpegPath, { allowEmpty: true }).trim();
  }
  if (env.XPC_FFMPEG_PATH !== undefined && String(env.XPC_FFMPEG_PATH).trim() !== '') {
    ffmpegPath = String(env.XPC_FFMPEG_PATH).trim();
  }
  if (ffmpegPath) {
    ffmpegPath = path.resolve(HELPER_DIR, ffmpegPath);
    try {
      if (!fs.statSync(ffmpegPath).isFile()) {
        warnings.push(`ffmpegPath 指向的不是文件：${ffmpegPath}；GIF 转码会失败。`);
      }
    } catch {
      warnings.push(`ffmpegPath 指定的文件不存在：${ffmpegPath}；GIF 转码会失败。`);
    }
  }

  return {
    configPath,
    helperDir: HELPER_DIR,
    host: '127.0.0.1',
    port,
    token,
    downloadRoot,
    rootOverride: Boolean(rootOverride),
    profileDir,
    browser,
    headless,
    userAgent,
    dohServer,
    viewport,
    deviceScaleFactor,
    maxDimension,
    settleMs,
    browserIdleMinutes,
    pageTimeoutMs,
    translationWaitMs,
    logFile,
    ffmpegPath,
    warnings,
  };
}

                                                                           
export function formatConfigError(err) {
  const message = err && err.message ? err.message : String(err);
  return message;
}

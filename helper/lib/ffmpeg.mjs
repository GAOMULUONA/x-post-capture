   
                                            
  
                                                                           
                                       
                                                                          
                                                         
                                                                                 
                                                                               
                       
  
                                                                               
                                                                            
                                                                               
                                                                           
                              
   
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { HELPER_DIR } from './config.mjs';
import { firstLine } from './util.mjs';

const require = createRequire(import.meta.url);
const MAX_CAPTURE_BYTES = 64 * 1024;

export class FfmpegError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FfmpegError';
  }
}

export class FfmpegTimeoutError extends FfmpegError {
  constructor(message) {
    super(message);
    this.name = 'FfmpegTimeoutError';
  }
}

function isFile(candidate) {
  try {
    return Boolean(candidate) && fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function installHint() {
  return '请确认 helper 目录已执行 pnpm install（@ffmpeg-installer/ffmpeg 包内置 Windows 二进制），'
    + '或在 helper/config.json 设置 ffmpegPath，或把 ffmpeg 加入 PATH。';
}

function installerBinary() {
  try {
    const installed = require('@ffmpeg-installer/ffmpeg');
    const candidate = installed && typeof installed.path === 'string' ? installed.path : null;
    if (isFile(candidate)) return candidate;
  } catch {
                                                       
  }
  return null;
}

function pathBinary(env) {
  const rawPath = env.PATH || env.Path || '';
  const names = process.platform === 'win32' ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg'];
  for (const dir of String(rawPath).split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir.replace(/^"|"$/g, ''), name);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

export function describeFfmpegSource(source) {
  switch (source) {
    case 'config': return 'config.ffmpegPath / XPC_FFMPEG_PATH';
    case 'bundled': return 'helper/bin';
    case 'installer': return '@ffmpeg-installer/ffmpeg';
    case 'path': return 'PATH';
    default: return source || 'unknown';
  }
}

   
                                                                              
                                                              
   
export function resolveFfmpeg(config = {}, env = process.env) {
  const configured = typeof config.ffmpegPath === 'string' ? config.ffmpegPath.trim() : '';
  if (configured) {
    const candidate = path.isAbsolute(configured) ? configured : path.resolve(HELPER_DIR, configured);
    if (!isFile(candidate)) {
      throw new FfmpegError(`配置的 ffmpeg 不存在或不是文件：${candidate}。请检查 helper/config.json 的 ffmpegPath（或环境变量 XPC_FFMPEG_PATH）。`);
    }
    return { path: candidate, source: 'config' };
  }

  const bundledName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const bundled = path.join(HELPER_DIR, 'bin', bundledName);
  if (isFile(bundled)) return { path: bundled, source: 'bundled' };

  const installed = installerBinary();
  if (installed) return { path: installed, source: 'installer' };

  const onPath = pathBinary(env);
  if (onPath) return { path: onPath, source: 'path' };

  throw new FfmpegError(`未找到 ffmpeg。GIF 转码依赖 ffmpeg。${installHint()}`);
}

                                                      
export function getFfmpegStatus(config = {}, env = process.env) {
  try {
    const found = resolveFfmpeg(config, env);
    return { available: true, source: found.source };
  } catch (err) {
    return {
      available: false,
      source: null,
      error: err && err.message ? err.message : String(err || '未找到 ffmpeg'),
    };
  }
}

function limitedAppend(current, chunk, limit) {
  if (!chunk || !chunk.length) return current;
  if (chunk.length >= limit) return chunk.subarray(chunk.length - limit);
  const merged = current.length ? Buffer.concat([current, chunk]) : chunk;
  return merged.length > limit ? merged.subarray(merged.length - limit) : merged;
}

   
                                                                               
                                                                                  
                                                        
   
export function runFfmpeg(executable, args, { timeoutMs = 120000, cwd, env = process.env, maxOutputBytes = MAX_CAPTURE_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof executable !== 'string' || !executable) {
      reject(new FfmpegError('未提供 ffmpeg 可执行文件路径。'));
      return;
    }
    let child;
    try {
      child = spawn(executable, Array.isArray(args) ? args.map(String) : [], {
        cwd: cwd || undefined,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(new FfmpegError(`无法启动 ffmpeg：${firstLine(err && err.message ? err.message : err, 300)}`));
      return;
    }

    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let settled = false;
    let timedOut = false;
    let timer = null;
    let killTimer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      timer = null;
      killTimer = null;
    };

    child.stdout.on('data', (chunk) => {
      stdout = limitedAppend(stdout, chunk, maxOutputBytes);
    });
    child.stderr.on('data', (chunk) => {
      stderr = limitedAppend(stderr, chunk, maxOutputBytes);
    });

    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      const message = err && err.code === 'ENOENT'
        ? `无法启动 ffmpeg（${executable}）：文件不存在或不可执行。${installHint()}`
        : `无法启动 ffmpeg：${firstLine(err && err.message ? err.message : err, 300)}`;
      reject(new FfmpegError(message));
    });

    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      const out = stdout.toString('utf8');
      const err = stderr.toString('utf8');
      if (timedOut) {
        reject(new FfmpegTimeoutError(`ffmpeg 执行超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`));
        return;
      }
      if (code !== 0) {
        const detail = firstLine(err || out || 'ffmpeg 没有输出错误信息', 500);
        reject(new FfmpegError(`ffmpeg 执行失败（退出码 ${code}）：${detail}`));
        return;
      }
      resolve({ code, stdout: out, stderr: err });
    });

    if (Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        try { child.kill(); } catch {                    }
                                                                              
                                                         
        killTimer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {              }
        }, 3000);
        if (typeof killTimer.unref === 'function') killTimer.unref();
      }, Number(timeoutMs));
    }
  });
}

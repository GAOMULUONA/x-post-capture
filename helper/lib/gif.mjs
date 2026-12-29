   
                                                                           
  
                                              
                                                                               
                                                                                
                                                                                 
                                                                              
                 
  
                                   
                                                                               
                                                                      
                                                                                
                                                                                 
                                                    
  
                                                                            
                                                                             
                                                                                
                                 
   
import fs from 'node:fs';
import path from 'node:path';
import {
  PathValidationError,
  validateFolder,
  resolveInsideRoot,
  friendlyFsError,
} from './paths.mjs';
import { JobError, errorMessage, firstLine, isPlainObject } from './util.mjs';
import {
  resolveFfmpeg,
  runFfmpeg,
  FfmpegError,
  FfmpegTimeoutError,
  describeFfmpegSource,
} from './ffmpeg.mjs';

const MAX_GIF_ITEMS = 20;
const GIF_JOB_BUDGET_MS = 300000;
const GIF_PASS_TIMEOUT_MS = 90000;
const GIF_MAX_BYTES = 64 * 1024 * 1024;
const GIF_MAX_SOURCE_BYTES = 300 * 1024 * 1024;
const GIF_ATTEMPTS = Object.freeze([
  Object.freeze({ maxWidth: 640, fps: 15 }),
  Object.freeze({ maxWidth: 480, fps: 12 }),
  Object.freeze({ maxWidth: 360, fps: 10 }),
]);

function splitUniqueName(basename) {
  const dot = basename.lastIndexOf('.');
  if (dot <= 0) return { stem: basename, ext: '' };
  return { stem: basename.slice(0, dot), ext: basename.slice(dot) };
}

function randomToken() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function validateGifRequest(body) {
  if (!isPlainObject(body)) throw new JobError('请求体必须是 JSON 对象。');
  let folder;
  try {
    folder = validateFolder(body.folder);
  } catch (err) {
    if (err instanceof PathValidationError) throw new JobError(err.message);
    throw err;
  }
  if (!Array.isArray(body.items)) throw new JobError('items 必须是数组。');
  if (body.items.length > MAX_GIF_ITEMS) throw new JobError(`items 数量过多（最多 ${MAX_GIF_ITEMS} 个）。`);
  return { folder, items: body.items };
}

function normalizeIndex(item, position) {
  const raw = item && typeof item === 'object' ? Number(item.index) : Number.NaN;
  return Number.isInteger(raw) && raw > 0 && raw <= 999999999 ? raw : position + 1;
}

function scaleFilter(preset) {
  return `fps=${preset.fps},scale=w='min(${preset.maxWidth},iw)':h=-2:flags=lanczos,setsar=1`;
}

function buildPassArgs(sourceAbs, paletteAbs, gifAbs, preset) {
  const base = scaleFilter(preset);
  const pass1 = [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-i', sourceAbs,
    '-an',
    '-vf', `${base},palettegen=max_colors=256:stats_mode=full`,
    '-frames:v', '1',
    paletteAbs,
  ];
  const pass2 = [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-i', sourceAbs,
    '-i', paletteAbs,
    '-filter_complex', `[0:v]${base}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
    '-an',
    '-loop', '0',
    gifAbs,
  ];
  return { pass1, pass2 };
}

async function fileSize(file) {
  try {
    const stat = await fs.promises.stat(file);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

async function removeQuietly(file) {
  if (!file) return;
  try { await fs.promises.unlink(file); } catch {              }
}

                                                                
async function readGifInfo(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const header = Buffer.alloc(10);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead < 10) return null;
    const signature = header.toString('ascii', 0, 6);
    if (signature !== 'GIF87a' && signature !== 'GIF89a') return null;
    const width = header.readUInt16LE(6);
    const height = header.readUInt16LE(8);
    if (!width || !height) return null;
    return { width, height, signature };
  } finally {
    try { await handle.close(); } catch {              }
  }
}

   
                                                                              
                                                                               
                                                              
   
async function finalizeTempFile(dirAbs, tempAbs, basename) {
  if (typeof basename !== 'string' || !basename || basename === '.' || basename === '..' || path.basename(basename) !== basename) {
    throw new Error('写入文件名无效。');
  }
  const { stem, ext } = splitUniqueName(basename);
  for (let n = 0; n < 5000; n += 1) {
    const name = n === 0 ? basename : `${stem} (${n})${ext}`;
    const target = path.join(dirAbs, name);
    let placeholder;
    try {
      placeholder = await fs.promises.open(target, 'wx');
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      throw err;
    }
    try {
      await placeholder.close();
      await fs.promises.rename(tempAbs, target);
      return { basename: name, absPath: target };
    } catch (err) {
      try { await fs.promises.unlink(target); } catch {              }
      throw err;
    }
  }
  throw new Error(`同名文件过多，无法为 ${basename} 生成唯一文件名。`);
}

   
                                                                        
                                                                        
                                                                              
   
async function convertOne({ index, sourceFile, sourceAbs, absFolder, ffmpegPath, deadline, logger }) {
  const errors = [];
  const basename = `gif_${index}.gif`;
  const token = randomToken();
  const tempGif = path.join(absFolder, `.xpc-gif-${index}-${token}.gif`);
  const palette = path.join(absFolder, `.xpc-gif-${index}-${token}.png`);
  let tooLarge = 0;
  let tooLargePreset = null;
  let lastError = null;
  let finished = false;

  const heartbeat = setInterval(() => {
    logger.info(`GIF 转码中：index=${index}，源=${sourceFile}，用时 ${Math.round((Date.now() - (deadline - GIF_JOB_BUDGET_MS)) / 1000)}s…`);
  }, 15000);

  try {
    for (let attempt = 0; attempt < GIF_ATTEMPTS.length; attempt += 1) {
      const preset = GIF_ATTEMPTS[attempt];
      lastError = null;
      const remaining = deadline - Date.now();
      if (remaining <= 1500) {
        lastError = new FfmpegTimeoutError(`GIF 转码超时：Helper 作业达到总时长上限（${Math.round(GIF_JOB_BUDGET_MS / 1000)} 秒）`);
        break;
      }
      await removeQuietly(tempGif);
      await removeQuietly(palette);
      const { pass1, pass2 } = buildPassArgs(sourceAbs, palette, tempGif, preset);
      logger.info(`GIF 转码开始：index=${index}，源=${sourceFile}，设置=${preset.maxWidth}px/${preset.fps}fps（尝试 ${attempt + 1}/${GIF_ATTEMPTS.length}）`);

      try {
        const remaining1 = deadline - Date.now();
        if (remaining1 <= 1000) throw new FfmpegTimeoutError('GIF 转码超时：Helper 作业达到总时长上限');
        await runFfmpeg(ffmpegPath, pass1, { timeoutMs: Math.min(GIF_PASS_TIMEOUT_MS, remaining1) });
        if (!(await fileSize(palette))) throw new Error('ffmpeg 未生成调色板文件');

        const remaining2 = deadline - Date.now();
        if (remaining2 <= 1000) throw new FfmpegTimeoutError('GIF 转码超时：Helper 作业达到总时长上限');
        await runFfmpeg(ffmpegPath, pass2, { timeoutMs: Math.min(GIF_PASS_TIMEOUT_MS, remaining2) });
        const size = await fileSize(tempGif);
        if (!size) throw new Error('ffmpeg 未生成 GIF 文件');
        if (size > GIF_MAX_BYTES) {
          tooLarge = size;
          tooLargePreset = preset;
          errors.push(`（${preset.maxWidth}px/${preset.fps}fps）GIF 为 ${(size / 1048576).toFixed(1)}MB，超过 ${Math.round(GIF_MAX_BYTES / 1048576)}MB 上限`);
          logger.warn(`GIF 体积过大：index=${index}，${preset.maxWidth}px/${preset.fps}fps，${(size / 1048576).toFixed(1)}MB；${attempt + 1 < GIF_ATTEMPTS.length ? '降低尺寸/帧率重试' : '不再重试'}`);
          await removeQuietly(tempGif);
          continue;
        }

        const info = await readGifInfo(tempGif);
        if (!info) throw new Error('输出不是有效的 GIF 文件');
        const finalFile = await finalizeTempFile(absFolder, tempGif, basename);
        finished = true;
        logger.info(
          `GIF 转码完成：${finalFile.basename}（index=${index}，源=${sourceFile}，${info.width}×${info.height}，${preset.fps}fps，${(size / 1048576).toFixed(1)}MB）`,
        );
        return {
          ok: true,
          index,
          type: 'gif',
          file: finalFile.basename,
          sourceFile,
          bytes: size,
          width: info.width,
          height: info.height,
          fps: preset.fps,
          maxWidth: preset.maxWidth,
        };
      } catch (err) {
        const message = errorMessage(err);
        lastError = err;
        if (err instanceof FfmpegTimeoutError) {
          errors.push(`（${preset.maxWidth}px/${preset.fps}fps）${message}`);
          await removeQuietly(tempGif);
          if (attempt + 1 < GIF_ATTEMPTS.length && deadline - Date.now() > 3000) {
            logger.warn(`GIF 转码超时：index=${index}，${preset.maxWidth}px/${preset.fps}fps；降低尺寸/帧率重试`);
            continue;
          }
          break;
        }
        if (err && typeof err.code === 'string' && err.code) {
          errors.push(`写入失败：${friendlyFsError(err)}`);
          break;
        }
        if (err instanceof FfmpegError) {
          errors.push(message);
          break;
        }
        errors.push(message);
        break;
      }
    }

    let error;
    if (tooLarge > 0 && !lastError) {
      error = `GIF 超过 ${Math.round(GIF_MAX_BYTES / 1048576)}MB 上限（已降至 ${tooLargePreset ? `${tooLargePreset.maxWidth}px/${tooLargePreset.fps}fps` : '最低设置'}，仍为 ${(tooLarge / 1048576).toFixed(1)}MB）`;
    } else if (lastError instanceof FfmpegTimeoutError) {
      error = `GIF 转码超时（Helper 作业总时长上限 ${Math.round(GIF_JOB_BUDGET_MS / 1000)} 秒）`;
    } else if (lastError) {
      error = errors[errors.length - 1] || errorMessage(lastError);
    } else if (tooLarge > 0) {
      error = `GIF 超过 ${Math.round(GIF_MAX_BYTES / 1048576)}MB 上限`;
    } else {
      error = 'GIF 转码失败';
    }
    return { ok: false, index, type: 'gif', sourceFile, error, errors };
  } finally {
    clearInterval(heartbeat);
    if (!finished) {
      await removeQuietly(tempGif);
      await removeQuietly(palette);
    } else {
      await removeQuietly(palette);
    }
  }
}

   
                                          
                                               
   
export function createGifJob({ config, logger }) {
  return async function gifJob(body) {
    const startedAt = Date.now();
    try {
      const req = validateGifRequest(body);
      const { folder, items } = req;
      if (!items.length) return { ok: true, folder, gifs: [], saved: 0, failed: 0 };

      let ffmpeg;
      try {
        ffmpeg = resolveFfmpeg(config);
      } catch (err) {
        throw new JobError(`GIF 转码不可用：${errorMessage(err)}`);
      }

      const absFolder = resolveInsideRoot(config.downloadRoot, folder);
      const deadline = startedAt + GIF_JOB_BUDGET_MS;
      const results = [];
      logger.info(`GIF 转码作业使用 ffmpeg：${ffmpeg.path}（来源：${describeFfmpegSource(ffmpeg.source)}）`);

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const index = normalizeIndex(item, i);
        if (!isPlainObject(item)) {
          results.push({ ok: false, index, type: 'gif', error: 'GIF 项格式无效（应为对象）。', errors: ['GIF 项格式无效（应为对象）。'] });
          continue;
        }

        let sourceFile = '';
        try {
          if (typeof item.sourceFile !== 'string') throw new Error('缺少 sourceFile（应为 gif_N.mp4）。');
          sourceFile = item.sourceFile.trim();
          if (!sourceFile) throw new Error('缺少 sourceFile（应为 gif_N.mp4）。');
          if (sourceFile !== path.basename(sourceFile) || /[\\/]/.test(sourceFile)) {
            throw new Error('sourceFile 只能是当前帖子目录内的 .mp4 文件名，不能包含路径。');
          }
          const expected = new RegExp(`^gif_${index}(?: \\(\\d+\\))?\\.mp4$`, 'i');
          if (!expected.test(sourceFile)) {
            throw new Error(`sourceFile 必须匹配 gif_${index}.mp4 或 gif_${index} (n).mp4。`);
          }
          const sourceAbs = path.join(absFolder, sourceFile);
          let stat;
          try {
            stat = await fs.promises.stat(sourceAbs);
          } catch (err) {
            if (err && err.code === 'ENOENT') throw new Error(`源 MP4 不存在：${sourceFile}`);
            throw new Error(`无法读取源 MP4：${friendlyFsError(err)}`);
          }
          if (!stat.isFile()) throw new Error(`源 MP4 不是文件：${sourceFile}`);
          if (!stat.size) throw new Error(`源 MP4 为空：${sourceFile}`);
          if (stat.size > GIF_MAX_SOURCE_BYTES) {
            throw new Error(`源 MP4 超过 ${Math.round(GIF_MAX_SOURCE_BYTES / 1048576)}MB，已拒绝转码`);
          }

          const result = await convertOne({
            index,
            sourceFile,
            sourceAbs,
            absFolder,
            ffmpegPath: ffmpeg.path,
            deadline,
            logger,
          });
          results.push(result);
          if (!result.ok) logger.warn(`GIF 转码失败：index=${index}，源=${sourceFile}，${firstLine(result.error, 240)}`);
        } catch (err) {
          const message = errorMessage(err);
          const failure = { ok: false, index, type: 'gif', sourceFile, error: message, errors: [message] };
          results.push(failure);
          logger.warn(`GIF 转码失败：index=${index}，源=${sourceFile || '(缺失)'}，${firstLine(message, 240)}`);
        }
      }

      const saved = results.filter((entry) => entry.ok).length;
      const failed = results.length - saved;
      logger.info(`GIF 作业完成：folder=${folder}，成功 ${saved} 个，失败 ${failed} 个，用时 ${Date.now() - startedAt}ms`);
      return { ok: true, folder, gifs: results, saved, failed };
    } catch (err) {
      const message = err instanceof JobError || err instanceof PathValidationError
        ? err.message
        : `GIF 作业内部错误：${errorMessage(err)}`;
      const stack = !(err instanceof JobError) && err && err.stack ? `\n${err.stack}` : '';
      logger.error(`GIF 作业失败：${message}${stack}`);
      return { ok: false, error: message };
    }
  };
}

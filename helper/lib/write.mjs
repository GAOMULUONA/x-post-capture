   
                                                                             
                                                                                 
                               
  
                                                                             
                                                                               
                                                                             
                                      
  
                                                                               
                                                                              
                                                                           
   
import path from 'node:path';
import {
  PathValidationError,
  validateRelativeFilePath,
  resolveInsideRoot,
  writeFileWithMode,
  friendlyFsError,
} from './paths.mjs';
import { JobError, errorMessage, firstLine, isPlainObject } from './util.mjs';

const MAX_FILES = 500;

function validateWriteRequest(body) {
  if (!isPlainObject(body)) throw new JobError('请求体必须是 JSON 对象。');
  if (!Array.isArray(body.files)) throw new JobError('请求体缺少 files 数组。');
  if (body.files.length > MAX_FILES) throw new JobError(`files 数量过多（最多 ${MAX_FILES} 个）。`);
  return body.files;
}

function describeRequested(value) {
  if (typeof value === 'string') return firstLine(value, 160);
  try {
    return firstLine(JSON.stringify(value), 160);
  } catch {
    return String(value);
  }
}

   
                                          
                                               
   
export function createWriteJob({ config, logger }) {
  return async function writeJob(body) {
    try {
      const files = validateWriteRequest(body);
      const results = [];

      for (const item of files) {
        const requested = isPlainObject(item) ? item.path : null;
        try {
          if (!isPlainObject(item)) throw new PathValidationError('files 的每一项都必须是对象。');
          const validated = validateRelativeFilePath(item.path);

          let mode = item.mode === undefined || item.mode === null || item.mode === '' ? 'uniquify' : item.mode;
          if (mode !== 'uniquify' && mode !== 'overwrite') {
            throw new PathValidationError('mode 只能是 "uniquify" 或 "overwrite"。');
          }
          if (typeof item.content !== 'string') {
            throw new PathValidationError('content 必须是字符串（UTF-8 文本）。');
          }

          const absPath = resolveInsideRoot(config.downloadRoot, validated.relativePath);
          const absDir = path.dirname(absPath);
          const baseName = path.basename(absPath);
          const payload = Buffer.from(item.content, 'utf8');

          let written;
          try {
            written = await writeFileWithMode(absDir, baseName, payload, { mode });
          } catch (err) {
            if (err instanceof PathValidationError) throw err;
            throw new Error(`写入失败：${friendlyFsError(err)}`);
          }

          const relativePath = [...validated.segments.slice(0, -1), written.basename].join('/');
          results.push({
            requested: item.path,
            ok: true,
            basename: written.basename,
            relativePath,
            bytes: payload.length,
            error: null,
          });
          logger.info(`文件已写入：${relativePath}（${mode === 'overwrite' ? '覆盖' : '唯一命名'}，${payload.length} 字节）`);
        } catch (err) {
          const message = err instanceof PathValidationError
            ? err.message
            : (err && err.message ? err.message : String(err));
          results.push({
            requested: requested === undefined ? null : requested,
            ok: false,
            error: message,
          });
          logger.warn(`文件写入失败：requested=${describeRequested(requested)}，${firstLine(message, 220)}`);
        }
      }

      const saved = results.filter((entry) => entry.ok).length;
      logger.info(`写入作业完成：成功 ${saved} 个，失败 ${results.length - saved} 个`);
      return { ok: true, files: results };
    } catch (err) {
      const message = err instanceof JobError ? err.message : `写入作业内部错误：${errorMessage(err)}`;
      const stack = !(err instanceof JobError) && err && err.stack ? `\n${err.stack}` : '';
      logger.error(`写入作业失败：${message}${stack}`);
      return { ok: false, error: message };
    }
  };
}

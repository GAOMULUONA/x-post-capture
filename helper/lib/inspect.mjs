   
                                                                      
  
                                                                      
                                                  
                                                                          
                                                                              
                                                                              
  
                                                                            
                                                                            
   
import fs from 'node:fs';
import path from 'node:path';
import {
  PathValidationError,
  validateFolder,
  resolveInsideRoot,
  friendlyFsError,
} from './paths.mjs';
import { JobError, errorMessage, isPlainObject } from './util.mjs';

const MAX_FILES = 5000;
const MAX_SNAPSHOTS = 50;
const MAX_META_BYTES = 2 * 1024 * 1024;
const POST_JSON_RE = /^post(?: \(\d+\))?\.json$/i;

function validateInspectRequest(body) {
  if (!isPlainObject(body)) throw new JobError('请求体必须是 JSON 对象。');
  let folder;
  try {
    folder = validateFolder(body.folder);
  } catch (err) {
    if (err instanceof PathValidationError) throw new JobError(err.message);
    throw err;
  }
  let tweetId = null;
  if (body.tweetId !== undefined && body.tweetId !== null && String(body.tweetId).trim() !== '') {
    tweetId = String(body.tweetId).trim();
    if (!/^\d{5,25}$/.test(tweetId)) throw new JobError('tweetId 无效（应为 5–25 位数字）。');
  }
  return { folder, tweetId };
}

function timestamp(value) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

   
                                          
                                               
   
export function createInspectJob({ config, logger }) {
  return async function inspectJob(body) {
    const startedAt = Date.now();
    try {
      const req = validateInspectRequest(body);
      const absFolder = resolveInsideRoot(config.downloadRoot, req.folder);

      let entries;
      try {
        entries = await fs.promises.readdir(absFolder, { withFileTypes: true });
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          return { ok: true, folder: req.folder, exists: false, files: [], snapshots: [] };
        }
        throw new JobError(`无法读取收藏目录（${req.folder}）：${friendlyFsError(err)}。`);
      }

      const files = [];
      const candidates = [];
      for (const entry of entries) {
        if (!entry || !entry.isFile()) continue;
        if (files.length >= MAX_FILES) break;
        const absPath = path.join(absFolder, entry.name);
        let stat;
        try {
          stat = await fs.promises.stat(absPath);
        } catch {
          continue;
        }
        files.push({ name: entry.name, bytes: stat.size, mtimeMs: Math.round(stat.mtimeMs) });
        if (POST_JSON_RE.test(entry.name)) candidates.push({ name: entry.name, absPath, stat });
      }
      files.sort((a, b) => a.name.localeCompare(b.name));
      const fileNameSet = new Set(files.map((entry) => entry.name));

      const snapshots = [];
      for (const candidate of candidates.slice(0, MAX_SNAPSHOTS)) {
        if (candidate.stat.size > MAX_META_BYTES) continue;
        let meta;
        try {
          const raw = await fs.promises.readFile(candidate.absPath, 'utf8');
          meta = JSON.parse(raw.replace(/^\uFEFF/, ''));
        } catch {
          continue;
        }
        if (!isPlainObject(meta)) continue;
        const metaTweetId = meta.tweet && meta.tweet.id != null ? String(meta.tweet.id) : null;
        if (req.tweetId && metaTweetId !== req.tweetId) continue;
        const textName = candidate.name.replace(/\.json$/i, '.txt');
        snapshots.push({
          metaFile: candidate.name,
          textFile: fileNameSet.has(textName) ? textName : null,
          meta,
          mtimeMs: Math.round(candidate.stat.mtimeMs),
        });
      }
      snapshots.sort((a, b) => (
        (timestamp(b.meta.savedAt) - timestamp(a.meta.savedAt))
        || (timestamp(b.meta.capturedAt) - timestamp(a.meta.capturedAt))
        || (b.mtimeMs - a.mtimeMs)
        || a.metaFile.localeCompare(b.metaFile)
      ));

      logger.info(`检查已有收藏：folder=${req.folder}，文件 ${files.length} 个，post*.json 快照 ${snapshots.length} 个，用时 ${Date.now() - startedAt}ms`);
      return { ok: true, folder: req.folder, exists: true, files, snapshots };
    } catch (err) {
      const message = err instanceof JobError || err instanceof PathValidationError
        ? err.message
        : `检查已有收藏内部错误：${errorMessage(err)}`;
      const stack = !(err instanceof JobError) && err && err.stack ? `\n${err.stack}` : '';
      logger.error(`检查已有收藏失败：${message}${stack}`);
      return { ok: false, error: message };
    }
  };
}

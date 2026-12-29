   
                                                                 
  
         
                                                                           
                                                                             
                                                                                
                                                                            
                                                                               
  
                                                                             
                                                                              
                                                                            
                                                                          
                                                                           
                                                                   
  
                                                                         
                                                                              
                                                                               
                                                                              
                                                                  
   
import fs from 'node:fs';
import path from 'node:path';
import { validateFolder, resolveInsideRoot, friendlyFsError } from './paths.mjs';
import { errorMessage } from './util.mjs';

export const ZIP_JOB_BUDGET_MS = 10 * 60 * 1000;
                                                                             
export const ZIP_MAX_TOTAL_BYTES = 4_000_000_000;
export const ZIP_MAX_ENTRIES = 10000;
export const ZIP_MAX_ARCHIVE_BYTES = 0xFFFFFFFF;
const MAX_NAME_BYTES = 0xFFFF;
const CHUNK_SIZE = 1024 * 1024;
const MAX_UNIQUE_ZIPS = 5000;

let crcTable = null;
function getCrcTable() {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  crcTable = table;
  return table;
}

                                                                            
export function crc32(data, seed = 0) {
  const table = getCrcTable();
  let c = (seed ^ 0xFFFFFFFF) >>> 0;
  for (const byte of data) c = table[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function zipError(message) {
  return new Error(message);
}

function checkDeadline(deadline) {
  if (deadline && Date.now() > deadline) {
    throw zipError('ZIP 打包超时（10 分钟），原文件未删除。');
  }
}

function dosDateTime(ms) {
  let date = new Date(Number.isFinite(ms) ? ms : Date.now());
  if (Number.isNaN(date.getTime()) || date.getFullYear() < 1980 || date.getFullYear() > 2107) date = new Date();
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const time = ((date.getHours() & 0x1F) << 11) | ((date.getMinutes() & 0x3F) << 5) | ((Math.floor(date.getSeconds() / 2)) & 0x1F);
  const day = (((year - 1980) & 0x7F) << 9) | (((date.getMonth() + 1) & 0x0F) << 5) | (date.getDate() & 0x1F);
  return { time, date: day };
}

   
                                                                          
                                                                              
                                                                            
                             
   
export function assertPostFolder(folder) {
  const parts = String(folder).split('/');
  if (!parts.length || parts.some((part) => !part)) {
    throw zipError('folder 不是有效的帖子目录。');
  }
  const leaf = parts[parts.length - 1];
  if (leaf.startsWith('.')) throw zipError('folder 不是有效的帖子目录。');
  if (/^\d{5,25}$/.test(leaf)) {
    if (parts.length < 3 || !/^\d{5,25}$/.test(parts[parts.length - 2])) {
      throw zipError('folder 不是帖子目录（新式目录应为 作者数字ID/帖子ID）。');
    }
    return 'numeric';
  }
  if (/^.+_\d{5,25}$/.test(leaf)) {
    if (parts.length < 2) throw zipError('folder 不是帖子目录。');
    return 'legacy';
  }
  throw zipError('folder 不是帖子目录（目录名未以帖子 ID 结尾）。');
}

async function realPostFolder(config, folder) {
  const rootAbs = path.resolve(config.downloadRoot);
  const absFolder = resolveInsideRoot(rootAbs, folder);
  let rootReal;
  let folderReal;
  let stat;
  try {
    rootReal = await fs.promises.realpath(rootAbs);
    folderReal = await fs.promises.realpath(absFolder);
    stat = await fs.promises.lstat(absFolder);
  } catch (err) {
    throw zipError(`找不到帖子目录：${folder}（${friendlyFsError(err)}）`);
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw zipError('帖子路径不是普通文件夹，已拒绝归档。');
  }
  const rel = path.relative(rootReal, folderReal);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw zipError('帖子目录不在 downloadRoot 内，已拒绝归档。');
  }
  return { rootAbs, rootReal, absFolder, folderReal, leaf: path.basename(absFolder) };
}

async function collectFiles(dirAbs, relPrefix, out, deadline) {
  checkDeadline(deadline);
  const entries = await fs.promises.readdir(dirAbs, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;                            
    const abs = path.join(dirAbs, entry.name);
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await collectFiles(abs, rel, out, deadline);
    } else if (entry.isFile()) {
      const st = await fs.promises.lstat(abs);
      if (st.isFile()) out.push({ abs, rel, size: st.size, mtimeMs: st.mtimeMs });
    }
                                                                                  
  }
  return out;
}

async function listPostFiles(absFolder, deadline) {
  const files = await collectFiles(absFolder, '', [], deadline);
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return files;
}

async function pathInfo(p) {
  try {
    return await fs.promises.lstat(p);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

async function chooseTarget(parentDir, leaf, mode) {
  if (mode === 'copy') {
    const target = path.join(parentDir, `${leaf}.zip`);
    const st = await pathInfo(target);
    if (!st) return { target, zipFile: `${leaf}.zip`, exists: false };
    if (!st.isFile()) throw zipError(`ZIP 目标已存在但不是文件：${leaf}.zip`);
    return { target, zipFile: `${leaf}.zip`, exists: true, bytes: st.size };
  }
  for (let n = 0; n < MAX_UNIQUE_ZIPS; n += 1) {
    const zipFile = n === 0 ? `${leaf}.zip` : `${leaf} (${n}).zip`;
    const target = path.join(parentDir, zipFile);
    const st = await pathInfo(target);
    if (!st) return { target, zipFile, exists: false };
  }
  throw zipError(`同名 ZIP 过多（超过 ${MAX_UNIQUE_ZIPS} 个），无法生成唯一文件名。`);
}

async function writeAt(handle, buffer, position) {
  let done = 0;
  while (done < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, done, buffer.length - done, position + done);
    if (!bytesWritten) throw zipError('写入 ZIP 失败：磁盘未接受数据。');
    done += bytesWritten;
  }
}

   
                                                                            
                                                                         
   
async function writeZip(tempPath, entries, deadline) {
  const handle = await fs.promises.open(tempPath, 'wx');
  let offset = 0;
  const central = [];
  const append = async (buffer) => {
    if (offset + buffer.length > ZIP_MAX_ARCHIVE_BYTES) {
      throw zipError('ZIP 归档超过 4GB（不支持 ZIP64），未生成 ZIP，原文件未删除。');
    }
    await writeAt(handle, buffer, offset);
    offset += buffer.length;
  };
  try {
    for (const entry of entries) {
      checkDeadline(deadline);
      const nameBuf = Buffer.from(entry.rel, 'utf8');
      if (nameBuf.length > MAX_NAME_BYTES) throw zipError(`文件名过长，无法打包：${entry.rel.slice(0, 80)}`);
      const dt = dosDateTime(entry.mtimeMs);
      const local = Buffer.alloc(30 + nameBuf.length);
      local.writeUInt32LE(0x04034B50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0x0800, 6);                                   
      local.writeUInt16LE(0, 8);          
      local.writeUInt16LE(dt.time, 10);
      local.writeUInt16LE(dt.date, 12);
      local.writeUInt32LE(0, 14);
      local.writeUInt32LE(0, 18);
      local.writeUInt32LE(0, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      local.writeUInt16LE(0, 28);
      nameBuf.copy(local, 30);
      const localOffset = offset;
      await append(local);

      let crc = 0;
      let size = 0;
      const stream = fs.createReadStream(entry.abs, { highWaterMark: CHUNK_SIZE });
      try {
        for await (const chunk of stream) {
          checkDeadline(deadline);
          size += chunk.length;
          if (size > ZIP_MAX_TOTAL_BYTES) throw zipError('ZIP 文件总大小超过上限（4GB），未生成 ZIP，原文件未删除。');
          crc = crc32(chunk, crc);
          if (offset + chunk.length > ZIP_MAX_ARCHIVE_BYTES) {
            throw zipError('ZIP 归档超过 4GB（不支持 ZIP64），未生成 ZIP，原文件未删除。');
          }
          await append(chunk);
        }
      } finally {
        stream.destroy();
      }
      const patch = Buffer.alloc(12);
      patch.writeUInt32LE(crc, 0);
      patch.writeUInt32LE(size, 4);
      patch.writeUInt32LE(size, 8);
      await writeAt(handle, patch, localOffset + 14);
      central.push({ name: entry.rel, nameBuf, crc, size, localOffset, time: dt.time, date: dt.date });
    }
    checkDeadline(deadline);
    const centralOffset = offset;
    let centralSize = 0;
    for (const entry of central) {
      const cd = Buffer.alloc(46 + entry.nameBuf.length);
      cd.writeUInt32LE(0x02014B50, 0);
      cd.writeUInt16LE(20, 4);                         
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0x0800, 8);
      cd.writeUInt16LE(0, 10);          
      cd.writeUInt16LE(entry.time, 12);
      cd.writeUInt16LE(entry.date, 14);
      cd.writeUInt32LE(entry.crc, 16);
      cd.writeUInt32LE(entry.size, 20);
      cd.writeUInt32LE(entry.size, 24);
      cd.writeUInt16LE(entry.nameBuf.length, 28);
      cd.writeUInt16LE(0, 30);
      cd.writeUInt16LE(0, 32);
      cd.writeUInt16LE(0, 34);
      cd.writeUInt16LE(0, 36);
      cd.writeUInt32LE(0, 38);
      cd.writeUInt32LE(entry.localOffset, 42);
      entry.nameBuf.copy(cd, 46);
      await append(cd);
      centralSize += cd.length;
    }
    if (central.length > 0xFFFF) throw zipError('ZIP 文件数超过 ZIP32 上限。');
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054B50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(central.length, 8);
    eocd.writeUInt16LE(central.length, 10);
    eocd.writeUInt32LE(centralSize, 12);
    eocd.writeUInt32LE(centralOffset, 16);
    eocd.writeUInt16LE(0, 20);
    await append(eocd);
    await handle.sync();
  } finally {
    await handle.close().catch(() => {});
  }
  return { entries: central, bytes: offset };
}

async function readExactly(handle, length, position, label = 'ZIP 校验') {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await handle.read(buffer, done, length - done, position + done);
    if (!bytesRead) throw zipError(`${label}：读取不完整。`);
    done += bytesRead;
  }
  return buffer;
}

   
                                                                          
                                                                             
                                                   
   
export async function verifyZipArchive(filePath, expected, deadline) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const stat = await handle.stat();
    const size = stat.size;
    if (size < 22) throw zipError('ZIP 校验失败：文件过短。');
    const tail = await readExactly(handle, 22, size - 22);
    if (tail.readUInt32LE(0) !== 0x06054B50) throw zipError('ZIP 校验失败：找不到结束记录。');
    if (tail.readUInt16LE(4) !== 0 || tail.readUInt16LE(6) !== 0) throw zipError('ZIP 校验失败：不支持分卷。');
    const countDisk = tail.readUInt16LE(8);
    const countTotal = tail.readUInt16LE(10);
    const cdSize = tail.readUInt32LE(12);
    const cdOffset = tail.readUInt32LE(16);
    if (countDisk !== countTotal || countTotal !== expected.length) throw zipError('ZIP 校验失败：条目数量不一致。');
    if (tail.readUInt16LE(20) !== 0) throw zipError('ZIP 校验失败：不支持注释。');
    if (cdOffset + cdSize + 22 !== size) throw zipError('ZIP 校验失败：中央目录位置异常。');
    const cd = await readExactly(handle, cdSize, cdOffset);
    const expectedByName = new Map(expected.map((entry) => [entry.name, entry]));
    const seen = new Set();
    let cursor = 0;
    for (let i = 0; i < countTotal; i += 1) {
      checkDeadline(deadline);
      if (cursor + 46 > cd.length) throw zipError('ZIP 校验失败：中央目录损坏。');
      if (cd.readUInt32LE(cursor) !== 0x02014B50) throw zipError('ZIP 校验失败：中央目录签名错误。');
      const flags = cd.readUInt16LE(cursor + 8);
      const method = cd.readUInt16LE(cursor + 10);
      const crc = cd.readUInt32LE(cursor + 16);
      const compSize = cd.readUInt32LE(cursor + 20);
      const uncompSize = cd.readUInt32LE(cursor + 24);
      const nameLen = cd.readUInt16LE(cursor + 28);
      const extraLen = cd.readUInt16LE(cursor + 30);
      const commentLen = cd.readUInt16LE(cursor + 32);
      const localOffset = cd.readUInt32LE(cursor + 42);
      if (flags & 0x0008) throw zipError('ZIP 校验失败：不支持数据描述符。');
      if (method !== 0) throw zipError('ZIP 校验失败：仅支持已存储条目。');
      if (cursor + 46 + nameLen + extraLen + commentLen > cd.length) throw zipError('ZIP 校验失败：条目越界。');
      const name = cd.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
      cursor += 46 + nameLen + extraLen + commentLen;
      const want = expectedByName.get(name);
      if (!want || seen.has(name)) throw zipError('ZIP 校验失败：条目集合不一致。');
      seen.add(name);
      if (crc !== want.crc || compSize !== want.size || uncompSize !== want.size) throw zipError(`ZIP 校验失败：${name} 的元数据不一致。`);
      const local = await readExactly(handle, 30, localOffset);
      if (local.readUInt32LE(0) !== 0x04034B50) throw zipError(`ZIP 校验失败：${name} 的本地文件头错误。`);
      const localFlags = local.readUInt16LE(6);
      const localMethod = local.readUInt16LE(8);
      const localCrc = local.readUInt32LE(14);
      const localComp = local.readUInt32LE(18);
      const localUncomp = local.readUInt32LE(22);
      const localNameLen = local.readUInt16LE(26);
      const localExtraLen = local.readUInt16LE(28);
      if (localFlags & 0x0008 || localMethod !== 0) throw zipError(`ZIP 校验失败：${name} 的本地头不支持。`);
      if (localCrc !== crc || localComp !== compSize || localUncomp !== uncompSize) throw zipError(`ZIP 校验失败：${name} 的本地头元数据不一致。`);
      const localNameBuf = await readExactly(handle, localNameLen, localOffset + 30);
      if (localNameBuf.toString('utf8') !== name) throw zipError(`ZIP 校验失败：${name} 的本地文件名不一致。`);
      const dataOffset = localOffset + 30 + localNameLen + localExtraLen;
      let position = dataOffset;
      let remaining = compSize;
      let calcCrc = 0;
      while (remaining > 0) {
        checkDeadline(deadline);
        const take = Math.min(CHUNK_SIZE, remaining);
        const chunk = await readExactly(handle, take, position);
        calcCrc = crc32(chunk, calcCrc);
        position += take;
        remaining -= take;
      }
      if (calcCrc !== crc) throw zipError(`ZIP 校验失败：${name} 的 CRC 不一致。`);
    }
    if (seen.size !== expected.length) throw zipError('ZIP 校验失败：存在未验证条目。');
    return true;
  } finally {
    await handle.close().catch(() => {});
  }
}

async function removePostFolder(absFolder) {
  await fs.promises.rm(absFolder, { recursive: true, force: false, maxRetries: 3, retryDelay: 100 });
}

async function packPost({ config, folder, mode, deadline, logger }) {
  const folderType = assertPostFolder(folder);
  if (mode === 'only' && folderType === 'legacy') {
    throw zipError('仅 ZIP 暂不支持旧式目录（handle_帖子ID）；请刷新 X 页面获取作者数字 ID 后重试，或改用「原文件 + ZIP」。');
  }
  const { absFolder, leaf } = await realPostFolder(config, folder);
  const entries = await listPostFiles(absFolder, deadline);
  if (!entries.length) throw zipError('帖子目录里没有可打包的文件，未生成 ZIP，原文件未删除。');
  if (entries.length > ZIP_MAX_ENTRIES) throw zipError(`文件数过多（${entries.length}，上限 ${ZIP_MAX_ENTRIES}），未生成 ZIP。`);
  let dataBytes = 0;
  let estimated = 22;
  for (const entry of entries) {
    dataBytes += entry.size;
    if (entry.size > ZIP_MAX_TOTAL_BYTES || dataBytes > ZIP_MAX_TOTAL_BYTES) {
      throw zipError('ZIP 文件总大小超过上限（4GB，不支持 ZIP64），未生成 ZIP，原文件未删除。');
    }
    const nameLen = Buffer.byteLength(entry.rel, 'utf8');
    if (nameLen > MAX_NAME_BYTES) throw zipError(`文件名过长，无法打包：${entry.rel.slice(0, 80)}`);
    estimated += entry.size + 30 + 46 + nameLen * 2;
    if (estimated > ZIP_MAX_ARCHIVE_BYTES) {
      throw zipError('ZIP 归档超过 4GB（不支持 ZIP64），未生成 ZIP，原文件未删除。');
    }
  }
  const parentDir = path.dirname(absFolder);
  const chosen = await chooseTarget(parentDir, leaf, mode);
  if (mode === 'copy' && chosen.exists) {
    if (logger && typeof logger.info === 'function') {
      logger.info(`ZIP 已存在，跳过：${chosen.zipFile}（${chosen.bytes} bytes）`);
    }
    return {
      ok: true, folder, mode, zipFile: chosen.zipFile, zipBytes: chosen.bytes,
      skipped: true, removedOriginal: false, entries: 0,
    };
  }

  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const tempPath = path.join(parentDir, `.xpc-zip-${leaf}-${token}.tmp`);
  let tempCreated = false;
  let zipDone = false;
  try {
    if (logger && typeof logger.info === 'function') {
      logger.info(`开始打包 ZIP：folder=${folder}，mode=${mode}，文件 ${entries.length} 个，原始大小 ${(dataBytes / 1048576).toFixed(1)}MB`);
    }
    tempCreated = true;
    const written = await writeZip(tempPath, entries, deadline);
    if (written.bytes > ZIP_MAX_ARCHIVE_BYTES) throw zipError('ZIP 归档超过 4GB（不支持 ZIP64），未生成 ZIP。');
    await verifyZipArchive(tempPath, written.entries, deadline);
                                                                                          
    const targetNow = await pathInfo(chosen.target);
    if (targetNow) {
      if (mode === 'copy') {
        await fs.promises.unlink(tempPath).catch(() => {});
        tempCreated = false;
        return {
          ok: true, folder, mode, zipFile: chosen.zipFile, zipBytes: targetNow.size || 0,
          skipped: true, removedOriginal: false, entries: 0,
        };
      }
      throw zipError(`目标 ZIP 在打包期间出现，未覆盖：${chosen.zipFile}`);
    }
    await fs.promises.rename(tempPath, chosen.target);
    zipDone = true;
    tempCreated = false;
    let removedOriginal = false;
    let cleanupError = null;
    if (mode === 'only') {
      try {
        await removePostFolder(absFolder);
        removedOriginal = true;
      } catch (err) {
        cleanupError = `ZIP 已生成，但删除原文件失败：${errorMessage(err)}（原文件已保留）`;
        if (logger && typeof logger.warn === 'function') logger.warn(`ZIP 原文件清理失败：${cleanupError}`);
      }
    }
    if (logger && typeof logger.info === 'function') {
      logger.info(`ZIP ${mode === 'only' ? '并清理原文件' : '打包'}完成：${chosen.zipFile}（${written.bytes} bytes；${written.entries.length} 个文件）`);
    }
    return {
      ok: true, folder, mode, zipFile: chosen.zipFile, zipBytes: written.bytes,
      skipped: false, removedOriginal, entries: written.entries.length,
      ...(cleanupError ? { cleanupError } : {}),
    };
  } catch (err) {
    if (tempCreated && !zipDone) {
      try { await fs.promises.unlink(tempPath); } catch {              }
    }
    throw err;
  }
}

   
                                                                              
                                                                       
   
export function createZipJob({ config, logger } = {}) {
  return async function zipJob(body) {
    try {
      if (!config) return { ok: false, error: 'Helper 配置尚未加载，无法生成 ZIP。' };
      const mode = body && body.mode;
      if (mode !== 'copy' && mode !== 'only') {
        return { ok: false, error: 'mode 只能是 copy（保留原文件）或 only（仅保留 ZIP）。' };
      }
      const folder = validateFolder(body && body.folder);
      const deadline = Date.now() + ZIP_JOB_BUDGET_MS;
      return await packPost({ config, folder, mode, deadline, logger });
    } catch (err) {
      const message = errorMessage(err);
      if (logger && typeof logger.warn === 'function') logger.warn(`ZIP 生成失败：${message}`);
      return { ok: false, error: message };
    }
  };
}

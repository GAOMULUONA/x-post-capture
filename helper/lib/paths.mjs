   
                                                     
  
                                                                              
                                                                                
                                                                                
                                                                                
                                                           
   
import fs from 'node:fs';
import path from 'node:path';

export class PathValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PathValidationError';
  }
}

const INVALID_CHARS_RE = /[<>:"/\\|?*\u0000-\u001F\u007F]/;
const RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)(\..*)?$/i;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function fail(message) {
  throw new PathValidationError(message);
}

function validateSegment(segment, label) {
  if (typeof segment !== 'string') fail(`${label} 含有无效路径段。`);
  if (segment === '') fail(`${label} 不能包含空路径段（连续的 /）。`);
  if (segment === '.' || segment === '..') fail(`${label} 不能包含 . 或 .. 路径段。`);
  if (segment.length > 120) fail(`${label} 的某个路径段过长（上限 120 字符）：${segment.slice(0, 30)}…`);
  if (INVALID_CHARS_RE.test(segment)) {
    fail(`${label} 含有 Windows 不允许的字符（< > : " / \\ | ? * 或控制字符）：${segment.slice(0, 60)}`);
  }
  if (/[. ]$/.test(segment)) fail(`${label} 的路径段不能以点或空格结尾：${segment.slice(0, 60)}`);
  if (RESERVED_NAME_RE.test(segment)) fail(`${label} 含有 Windows 保留名称（CON、PRN、AUX、NUL、COM1-9、LPT1-9、CONIN$、CONOUT$）：${segment.slice(0, 60)}`);
  return segment;
}

   
                                                                                
                                                                           
                                                                               
                                                                         
   
export function validateFolder(input) {
  if (input == null) fail('缺少输出目录 folder。');
  if (typeof input !== 'string') fail('folder 必须是字符串。');
  let raw = input.trim();
  if (!raw) fail('缺少输出目录 folder。');
  raw = raw.replace(/\\/g, '/');
  if (raw.startsWith('/')) fail('folder 必须是相对 downloadRoot 的目录，不能是绝对路径或 UNC 路径。');
  if (/^[A-Za-z]:/.test(raw)) fail('folder 不能包含盘符或绝对路径。');
  raw = raw.replace(/\/+$/, '');
  if (!raw) fail('缺少输出目录 folder。');
  const segments = raw.split('/').map((segment) => validateSegment(segment, 'folder'));
  if (segments.length > 8) fail('folder 层级过深（最多 8 层）。');
  const normalized = segments.join('/');
  if (normalized.length > 300) fail('folder 路径过长（上限 300 字符）。');
  return normalized;
}

   
                                                                           
                                                                  
                                                 
   
export function validateRelativeFilePath(input) {
  if (typeof input !== 'string') fail('path 必须是字符串。');
  if (!input) fail('path 不能为空。');
  if (input !== input.trim()) fail('path 首尾不能有空白字符。');
  const raw = input;
  if (raw.includes('\\')) fail('path 必须使用 / 作为路径分隔符，不能包含反斜杠。');
  if (raw.startsWith('/')) fail('path 必须是相对 downloadRoot 的路径，不能以 / 开头。');
  if (/^[A-Za-z]:/.test(raw)) fail('path 不能包含盘符或绝对路径。');
  if (raw.includes('\0')) fail('path 不能包含空字符。');
  const parts = raw.split('/');
  if (parts.length > 16) fail('path 层级过深（最多 16 层）。');
  const segments = parts.map((segment) => validateSegment(segment, 'path'));
  if (raw.length > 400) fail('path 过长（上限 400 字符）。');
  return { requested: input, segments, relativePath: segments.join('/') };
}

   
                                                                             
                                                              
   
export function resolveInsideRoot(root, relativePath) {
  const rootAbs = path.resolve(root);
  const targetAbs = path.resolve(rootAbs, ...String(relativePath).split('/'));
  const rel = path.relative(rootAbs, targetAbs);
  const first = rel.split(path.sep)[0];
  if (!rel || first === '..' || path.isAbsolute(rel)) {
    fail('解析后的路径不在 downloadRoot 内，已拒绝。');
  }
  return targetAbs;
}

                                                                        
export function validatePngFileName(input) {
  if (input == null || input === '') return 'post.png';
  if (typeof input !== 'string') fail('fileName 必须是字符串。');
  if (input !== input.trim()) fail('fileName 首尾不能有空白字符。');
  const name = input;
  if (!/\.png$/i.test(name)) fail('fileName 必须是以 .png 结尾的文件名（例如 post.png）。');
  if (name.length > 120) fail('fileName 过长（上限 120 字符）。');
  if (INVALID_CHARS_RE.test(name)) {
    fail('fileName 必须是不含路径的 .png 文件名（不能含 / \\ < > : " | ? * 等字符）。');
  }
  if (/[. ]$/.test(name)) fail('fileName 不能以点或空格结尾。');
  if (RESERVED_NAME_RE.test(name)) fail('fileName 是 Windows 保留名称，请换一个名字。');
  if (!name.slice(0, -4).trim()) fail('fileName 的文件名主体不能为空。');
  return name;
}

                                                                                
function splitUniqueName(basename) {
  const ext = path.extname(basename);
  if (!ext || ext === basename) return { stem: basename, ext: '' };
  return { stem: basename.slice(0, -ext.length), ext };
}

   
                                      
                                                                                        
                                                     
                                                                         
   
export async function writeFileWithMode(dirAbs, basename, data, { mode = 'uniquify' } = {}) {
  if (typeof basename !== 'string' || !basename || basename === '.' || basename === '..' || path.basename(basename) !== basename) {
    fail('写入文件名无效。');
  }
  const dir = path.resolve(dirAbs);
  await fs.promises.mkdir(dir, { recursive: true });
  const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');

  if (mode === 'overwrite') {
    const target = path.join(dir, basename);
    await fs.promises.writeFile(target, payload);
    return { basename, absPath: target, bytes: payload.length };
  }

  const { stem, ext } = splitUniqueName(basename);
  const maxAttempts = 5000;
  for (let n = 0; n < maxAttempts; n += 1) {
    const name = n === 0 ? basename : `${stem} (${n})${ext}`;
    const target = path.join(dir, name);
    try {
                                                                                  
                                                 
      await fs.promises.writeFile(target, payload, { flag: 'wx' });
      return { basename: name, absPath: target, bytes: payload.length };
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      throw err;
    }
  }
  throw new Error(`同名文件过多，无法为 ${basename} 生成唯一文件名。`);
}

   
                                                                          
                                                                             
                                                                             
                                                                         
                                                                        
                                     
   
export async function replaceFileWithMode(dirAbs, basename, data) {
  if (typeof basename !== 'string' || !basename || basename === '.' || basename === '..' || path.basename(basename) !== basename) {
    fail('写入文件名无效。');
  }
  if (INVALID_CHARS_RE.test(basename) || /[. ]$/.test(basename) || RESERVED_NAME_RE.test(basename)) {
    fail('写入文件名含有 Windows 不允许的字符或保留名称。');
  }
  const dir = path.resolve(dirAbs);
  await fs.promises.mkdir(dir, { recursive: true });
  const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  const target = path.join(dir, basename);
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const temp = path.join(dir, `.${basename}.${token}.tmp`);
  try {
    await fs.promises.writeFile(temp, payload, { flag: 'wx' });
    await fs.promises.rename(temp, target);
  } catch (err) {
    try { await fs.promises.unlink(temp); } catch {              }
    throw err;
  }
  return { basename, absPath: target, bytes: payload.length };
}

                                                                               
export function readPngSize(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height) return null;
  return { width, height };
}

                                                                  
export function friendlyFsError(err) {
  const code = err && err.code ? String(err.code) : '';
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      return `没有写入权限（${code}）`;
    case 'ENOSPC':
      return '磁盘空间不足（ENOSPC）';
    case 'EISDIR':
      return '目标路径是一个目录（EISDIR）';
    case 'ENOTDIR':
      return '父路径不是目录（ENOTDIR）';
    case 'ENOENT':
      return '路径不存在（ENOENT），可能父目录被移除';
    case 'ENAMETOOLONG':
      return '路径过长（ENAMETOOLONG）';
    case 'EBUSY':
      return '文件被其他程序占用（EBUSY）';
    default:
      return (err && err.message) || String(err) || '未知文件系统错误';
  }
}

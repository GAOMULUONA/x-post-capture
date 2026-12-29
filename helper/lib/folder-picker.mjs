   
                                                                
  
                                                                        
                                                                       
                                                                              
                                                                            
                                                                            
                                                                             
                                                                               
                                                                       
  
                                                                             
                                                                              
                                                                           
                                                                                
                                                        
   
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { errorMessage } from './util.mjs';
import { friendlyFsError } from './paths.mjs';

export const FOLDER_PICKER_TIMEOUT_MS = 10 * 60 * 1000;
export const FOLDER_PICKER_TITLE = '选择 X 帖子收藏的保存根目录';
const MAX_PICKER_OUTPUT_BYTES = 64 * 1024;

export class FolderPickerError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FolderPickerError';
  }
}

   
                                                                             
                                                                              
                                                                          
   
export function buildFolderPickerScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'try {',
    '  Add-Type -AssemblyName System.Windows.Forms',
    '  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    '  $dialog.Description = [string]$env:XPC_PICKER_TITLE',
    '  if ($dialog.PSObject.Properties["UseDescriptionForTitle"]) { $dialog.UseDescriptionForTitle = $true }',
    '  $dialog.ShowNewFolderButton = $true',
    '  $initial = [string]$env:XPC_PICKER_INITIAL',
    '  if ($initial -and (Test-Path -LiteralPath $initial -PathType Container)) { $dialog.SelectedPath = $initial }',
    '  $result = $dialog.ShowDialog()',
    '  if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.SelectedPath) {',
    '    $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$dialog.SelectedPath)',
    "    Write-Output ('OK:' + [Convert]::ToBase64String($bytes))",
    '  } else {',
    "    Write-Output 'CANCEL'",
    '  }',
    '} catch {',
    '  $message = [string]$_.Exception.Message',
    '  $bytes = [System.Text.Encoding]::UTF8.GetBytes($message)',
    "  Write-Output ('ERR:' + [Convert]::ToBase64String($bytes))",
    '  exit 2',
    '}',
  ].join('\n');
}

function decodeBase64Utf8(value) {
  try {
    return Buffer.from(String(value || ''), 'base64').toString('utf8');
  } catch {
    return '';
  }
}

                                                                            
export function parseFolderPickerOutput(stdout, stderr = '') {
  const lines = String(stdout == null ? '' : stdout)
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (line === 'CANCEL') return { status: 'cancelled' };
    if (line.startsWith('OK:')) {
      const selected = decodeBase64Utf8(line.slice(3));
      if (selected) return { status: 'ok', path: selected };
      return { status: 'error', error: '目录选择框没有返回有效的文件夹路径' };
    }
    if (line.startsWith('ERR:')) {
      const detail = decodeBase64Utf8(line.slice(4)) || '未知错误';
      return { status: 'error', error: `无法打开系统文件夹选择框：${detail}` };
    }
  }
  const detail = String(stderr == null ? '' : stderr).trim().split(/\r?\n/).find(Boolean) || '';
  return {
    status: 'error',
    error: `目录选择框没有返回有效结果${detail ? `：${detail.slice(0, 300)}` : ''}`,
  };
}

                                                                             
export function resolvePowerShellPath(env = process.env) {
  const root = String(env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || '').trim();
  if (root) {
    const candidate = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
                        
    }
  }
  return 'powershell.exe';
}

   
                                                                               
                                                                          
                                         
   
export function runFolderPicker({
  initialPath = '',
  title = FOLDER_PICKER_TITLE,
  spawnImpl = spawn,
  env = process.env,
  platform = process.platform,
  timeoutMs = FOLDER_PICKER_TIMEOUT_MS,
} = {}) {
  if (platform !== 'win32') {
    return Promise.resolve({
      status: 'error',
      error: '选择文件夹目前只支持 Windows；请手动编辑 helper/config.json 的 downloadRoot 并重启 Helper。',
    });
  }
  return new Promise((resolve) => {
    let child = null;
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    try {
      const encoded = Buffer.from(buildFolderPickerScript(), 'utf16le').toString('base64');
      const args = ['-NoLogo', '-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded];
      child = spawnImpl(resolvePowerShellPath(env), args, {
        windowsHide: true,
        env: {
          ...env,
          XPC_PICKER_INITIAL: typeof initialPath === 'string' ? initialPath : '',
          XPC_PICKER_TITLE: typeof title === 'string' && title ? title : FOLDER_PICKER_TITLE,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish({ status: 'error', error: `无法启动系统文件夹选择框：${errorMessage(err)}` });
      return;
    }

    const killChild = () => {
      try { child.kill(); } catch {              }
    };

    const append = (which, chunk) => {
      if (settled) return;
      if (which === 'out') {
        stdout += chunk;
        if (Buffer.byteLength(stdout) > MAX_PICKER_OUTPUT_BYTES) {
          finish({ status: 'error', error: '目录选择框输出异常（超过 64KB），已中止' });
          killChild();
        }
      } else {
        stderr += chunk;
        if (Buffer.byteLength(stderr) > MAX_PICKER_OUTPUT_BYTES) stderr = stderr.slice(0, MAX_PICKER_OUTPUT_BYTES);
      }
    };

    if (child.stdout) child.stdout.on('data', (chunk) => append('out', chunk.toString('utf8')));
    if (child.stderr) child.stderr.on('data', (chunk) => append('err', chunk.toString('utf8')));
    child.on('error', (err) => finish({ status: 'error', error: `无法启动系统文件夹选择框：${errorMessage(err)}` }));
    child.on('close', (code) => {
      if (settled) return;
      const parsed = parseFolderPickerOutput(stdout, stderr);
      if (parsed.status === 'ok' || parsed.status === 'cancelled') {
        finish(parsed);
        return;
      }
      if (parsed.status === 'error' && parsed.error && !/没有返回有效结果/.test(parsed.error)) {
        finish(parsed);
        return;
      }
      finish({
        status: 'error',
        error: `目录选择框异常退出（退出码 ${code == null ? '未知' : code}）${parsed.error ? `：${parsed.error}` : ''}`,
      });
    });

    const minutes = Math.max(1, Math.round(timeoutMs / 60000));
    timer = setTimeout(() => {
      finish({ status: 'error', error: `目录选择超时（${minutes} 分钟），已关闭选择框；保存根目录未改变。` });
      killChild();
    }, timeoutMs);
  });
}

                                                   
export function normalizeSelectedRoot(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new FolderPickerError('目录选择框没有返回文件夹路径。');
  }
  if (raw.includes('\0')) throw new FolderPickerError('所选路径包含无效字符，未保存。');
  if (!path.isAbsolute(raw)) throw new FolderPickerError(`所选路径不是绝对路径：${raw}`);
  return path.resolve(raw);
}

                                                                         
export async function assertWritableDirectory(dirAbs) {
  let stat;
  try {
    stat = await fs.promises.stat(dirAbs);
  } catch (err) {
    throw new FolderPickerError(`所选目录不可用：${dirAbs}（${friendlyFsError(err)}）`);
  }
  if (!stat.isDirectory()) throw new FolderPickerError(`所选路径不是文件夹：${dirAbs}`);

  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const probe = path.join(dirAbs, `.xpc-write-test-${token}.tmp`);
  try {
    await fs.promises.writeFile(probe, 'xpc', { flag: 'wx' });
  } catch (err) {
    throw new FolderPickerError(`所选目录不可写：${dirAbs}（${friendlyFsError(err)}）`);
  } finally {
    try { await fs.promises.unlink(probe); } catch {              }
  }
}

   
                                                                             
                                                                          
                                                                    
   
export async function saveDownloadRootToConfigFile(configPath, nextRoot) {
  if (typeof configPath !== 'string' || !configPath.trim()) {
    throw new FolderPickerError('Helper 配置文件路径未知，无法保存保存根目录。');
  }
  const configAbs = path.resolve(configPath);
  let text;
  try {
    text = await fs.promises.readFile(configAbs, 'utf8');
  } catch (err) {
    throw new FolderPickerError(`无法读取 Helper 配置文件：${configAbs}（${friendlyFsError(err)}）`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new FolderPickerError(`Helper 配置文件不是有效的 JSON，保存根目录未修改：${errorMessage(err)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new FolderPickerError(`Helper 配置文件最外层必须是 JSON 对象，保存根目录未修改：${configAbs}`);
  }
  const previous = typeof parsed.downloadRoot === 'string' ? parsed.downloadRoot : null;
  parsed.downloadRoot = nextRoot;
  const payload = Buffer.from(JSON.stringify(parsed, null, 2) + '\n', 'utf8');
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const temp = path.join(path.dirname(configAbs), `.${path.basename(configAbs)}.${token}.tmp`);
  try {
    await fs.promises.writeFile(temp, payload, { flag: 'wx' });
    await fs.promises.rename(temp, configAbs);
  } catch (err) {
    try { await fs.promises.unlink(temp); } catch {              }
    throw new FolderPickerError(`无法写入 Helper 配置文件：${configAbs}（${friendlyFsError(err)}）`);
  }
  return { configPath: configAbs, previous };
}

   
                       
                                                                                        
                                                        
                                                                            
   
export function createFolderPicker({ config, logger, runPicker = runFolderPicker } = {}) {
  let busy = false;

  async function choose() {
    if (busy) return { ok: false, error: '文件夹选择框已打开，请先完成或取消当前选择。' };
    if (!config || typeof config !== 'object') return { ok: false, error: 'Helper 配置尚未加载，无法选择保存根目录。' };
    if (config.rootOverride) {
      return {
        ok: false,
        error: '保存根目录当前由环境变量 XPC_HELPER_ROOT 指定，无法通过目录选择器修改。请移除该环境变量并重启 Helper 后再试。',
      };
    }
    if (typeof config.configPath !== 'string' || !config.configPath.trim()) {
      return { ok: false, error: 'Helper 配置文件路径未知，无法保存保存根目录。' };
    }
    const previous = config.downloadRoot;
    busy = true;
    try {
      if (logger && typeof logger.info === 'function') {
        logger.info(`打开保存根目录选择框（当前：${previous}）`);
      }
      const picked = await runPicker({ initialPath: previous, title: FOLDER_PICKER_TITLE });
      if (!picked || picked.status === 'cancelled') {
        return { ok: true, cancelled: true, downloadRoot: previous };
      }
      if (picked.status !== 'ok' || typeof picked.path !== 'string' || !picked.path) {
        return { ok: false, error: (picked && picked.error) || '目录选择失败' };
      }
      const nextRoot = normalizeSelectedRoot(picked.path);
      await assertWritableDirectory(nextRoot);
      const saved = await saveDownloadRootToConfigFile(config.configPath, nextRoot);
      config.downloadRoot = nextRoot;
      if (logger && typeof logger.info === 'function') {
        logger.info(`保存根目录已更新：${previous} → ${nextRoot}（写入 ${saved.configPath}；对之后的收藏生效）`);
      }
      return { ok: true, cancelled: false, downloadRoot: nextRoot, previous };
    } catch (err) {
      const message = errorMessage(err);
      if (logger && typeof logger.warn === 'function') logger.warn(`选择保存根目录失败：${message}`);
      return { ok: false, error: message };
    } finally {
      busy = false;
    }
  }

  return {
    choose,
    get busy() {
      return busy;
    },
  };
}

   
                                                       
                                                                                
                                                                   
   
import fs from 'node:fs';
import path from 'node:path';

function stamp(date = new Date()) {
  const pad = (n, len = 2) => String(Math.abs(n)).padStart(len, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

export function createLogger({ logFile = null } = {}) {
  let filePath = logFile || null;
  let fileBroken = false;

  if (filePath) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.appendFileSync(filePath, '', 'utf8');
    } catch (err) {
      fileBroken = true;
      console.error(`[x-post-capture-helper] 无法写入日志文件 ${filePath}：${err && err.message ? err.message : err}；之后只输出到控制台。`);
    }
  }

  function write(level, message) {
    const line = `${stamp()} [${level}] ${message}`;
    if (level === 'ERROR') console.error(line);
    else if (level === 'WARN') console.warn(line);
    else console.log(line);
    if (filePath && !fileBroken) {
      try {
        fs.appendFileSync(filePath, `${line}\n`, 'utf8');
      } catch (err) {
        fileBroken = true;
        console.error(`[x-post-capture-helper] 写入日志文件失败：${err && err.message ? err.message : err}；之后只输出到控制台。`);
      }
    }
  }

  return {
    logPath: filePath,
    info(message) {
      write('INFO', String(message));
    },
    warn(message) {
      write('WARN', String(message));
    },
    error(message) {
      write('ERROR', String(message));
    },
  };
}

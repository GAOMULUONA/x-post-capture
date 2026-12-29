   
                                                              
   

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

                                                                             
export class JobError extends Error {
  constructor(message) {
    super(message);
    this.name = 'JobError';
  }
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function errorMessage(err) {
  if (err && typeof err === 'object' && typeof err.message === 'string' && err.message) return err.message;
  return String(err == null ? '未知错误' : err);
}

                                                                                 
export function firstLine(value, max = 240) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

                                                                          
export async function withTimeout(promise, ms, fallback) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), Math.max(0, Number(ms) || 0));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

                                                     
export function isLoginUrl(rawUrl) {
  try {
    const url = new URL(String(rawUrl || ''));
    return /\/(?:i\/flow\/)?(?:login|signup|account\/access)(?:\/|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

                                                                                                
export function looksLikeBrowserGone(err) {
  const message = errorMessage(err);
  return /Target (?:page, context or browser )?(?:closed|disconnected|crashed)|Target page, context or browser has been closed|Target closed|browser has been closed|Browser has been closed|browser has disconnected|Connection closed|Protocol error|Session closed|Target crashed|Page crashed/i
    .test(message);
}

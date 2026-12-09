export type Link = { code?: string; lan?: string; remote?: string };

/** Parse share://pair?code=123456&lan=192.168.1.5&remote=https://share.norrita.com */
export function parsePairLink(text: string): Link | null {
  const m = text.trim().match(/^share:\/\/pair\?(.+)$/i);
  if (!m) return null;
  const out: Link = {};
  for (const part of m[1].split('&')) {
    const [k, v = ''] = part.split('=');
    const val = decodeURIComponent(v);
    if (k === 'code' || k === 'lan' || k === 'remote') out[k] = val;
  }
  return out;
}

export const validIp = (ip: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip);
export const validRemote = (url: string) => /^https:\/\/[^/?#\s]+$/i.test(url.replace(/\/$/, ''));


export const HIDDEN = '[가림]';
const PRIVATE = [
  /-----BEGIN [\s\S]*?(?:-----END [^-]*-----|$)/g,
  /\bBearer\s+[\w.+/=-]{4,}/gi,
  /\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[A-Za-z0-9_-]{8,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g,
  /(?:비밀번호|비밀키|인증키|패스워드|토큰|password|passwd|secret|token|api[ _-]?key)\s*[:=]\s*\S+/gi,
  /\bdata:[\w/+.-]+[;,]\S*/gi,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  /(?<!\d)01[016789][- .]?\d{3,4}[- .]?\d{4}(?!\d)/g,
  /(?<!\d)\d{6}-[1-4]\d{6}(?!\d)/g,
];
/** What of a text may go out: hidden values go first, and only then is it cut. */
export function shared(text: string, most = Infinity) {
  let said = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, (url) => url.replace(/\/\/[^/\s@]*@/, '//').replace(/[?#]\S*$/, ''));
  for (const form of PRIVATE) said = said.replace(form, HIDDEN);
  said = said.trim();
  return said.length > most ? said.slice(0, most) + '…' : said;
}

/**
 * Both ends of a long name stay, because names often differ at the end. What has to be hidden goes first:
 * a part of such a value is no longer known as one.
 */
export function shortName(name: string): string {
  if (name.length <= 40) return name;
  const said = shared(name);
  return said.length > 40 ? said.slice(0, 24) + '…' + said.slice(-15) : said;
}

/** The same for words that only keep their beginning. */
export const shortText = (text: string, most: number) => text.length > most ? shared(text).slice(0, most) : text;

/** Whether a text fills the room that it was cut to. */
export const fills = (text: string, most: number) => text.length >= most - 1;
/** What came here cut to so many characters may end in the first part of a hidden value. These are written in ASCII, so such an end goes, with the digits before it. */
export const withoutCutEnd = (text: string, most: number) => fills(text, most) ? text.replace(/[\d\s().-]*[!-~]+\s*$/, '…') : text;

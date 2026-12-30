import { googleDark, googleLight } from './google-mark.ts';
import { loginText, type LoginLocale } from './locale.ts';
import { sha256 } from './seal.ts';

/** Who answers questions about this address: the mail address in LOGIN_CONTACT, or the project on GitHub. */
export const contactOf = (mail = '') => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) ? { href: 'mailto:' + mail, label: mail } : { href: 'https://github.com/project820', label: 'github.com/project820' };
type Contact = ReturnType<typeof contactOf>;
/** Where people get their own Anthill. */
const PROJECT = 'https://github.com/project820/anthill';

const escape = (text: string) => text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);
const MARK = '<rect x="1.5" y="3" width="8" height="6" rx="1.5"/><rect x="12.5" y="13" width="8" height="6" rx="1.5"/><path d="M9.5 6C15 6 7 16 12.5 16" fill="none"';
const ICON = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22" fill="#6f6f76">${MARK} stroke="#6f6f76" stroke-width="1.6"/></svg>`);

// Colors, corners and type follow packages/web/src/styles.css. The Google button follows Google's sign-in branding guidelines.
const STYLE = `:root{color-scheme:light dark;--bg:#fafafa;--surface:#fff;--line:rgb(23 23 23/.08);--line-2:rgb(23 23 23/.14);--text:#171717;--text-2:#525252;--focus:#1f5fd6;--hover:#ececee;
--g-fill:#fff;--g-line:#747775;--g-text:#1f1f1f;--shadow:0 8px 24px rgb(0 0 0/.08),0 1px 2px rgb(0 0 0/.06)}
@media(prefers-color-scheme:dark){:root{--bg:#1c1c1f;--surface:#202024;--line:rgb(237 237 237/.08);--line-2:rgb(237 237 237/.14);--text:#ededed;--text-2:#a8a8ae;--focus:#7aaeff;--hover:#323237;
--g-fill:#131314;--g-line:#8e918f;--g-text:#e3e3e3;--shadow:0 12px 32px rgb(0 0 0/.45)}}
*{box-sizing:border-box}
body{margin:0;min-width:320px;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px 16px;background:var(--bg);color:var(--text);
font:15px/1.6 Montserrat,"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;word-break:keep-all;overflow-wrap:break-word;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:400px;padding:28px;background:var(--surface);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow)}
main.long{max-width:640px}
h1,h2,p,ul{margin:0}
.brand{display:flex;align-items:center;gap:8px;margin-bottom:28px;font-size:14px;font-weight:600}
h1{font-size:20px;line-height:1.4;font-weight:600}
.host{font-size:26px;line-height:1.3;overflow-wrap:anywhere;word-break:normal}
h2{margin-top:24px;font-size:15px;font-weight:600}
p,li{color:var(--text-2)}
h1+p{margin-top:10px}
p+p{margin-top:12px}
h2+p,h2+ul{margin-top:6px}
ul{padding-left:20px}
form{margin-top:24px}
a{color:inherit;text-underline-offset:3px}
a:hover{color:var(--text)}
nav{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:24px;font-size:14px;color:var(--text-2)}
nav a{padding:6px 0}
.button{display:flex;align-items:center;justify-content:center;min-height:44px;margin-top:24px;padding:0 16px;border:1px solid var(--line-2);border-radius:8px;color:var(--text);font-size:14px;font-weight:500;text-decoration:none}
.button:hover{background:var(--hover)}
.google{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:44px;padding:0 12px;border:1px solid var(--g-line);border-radius:8px;background:var(--g-fill);color:var(--g-text);
font:500 14px/20px "Google Sans",Roboto,Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;cursor:pointer}
.google:hover{box-shadow:0 1px 3px rgb(0 0 0/.3)}
.google img{display:block}
:is(a,button):focus-visible{outline:2px solid var(--focus);outline-offset:3px;border-radius:8px}
hr{margin:32px 0 28px;border:0;border-top:1px solid var(--line)}
@media(max-width:400px){main{padding:24px 20px}.host{font-size:22px}}`;

const page = (locale: LoginLocale, title: string, body: string, kind = '') => `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><link rel="icon" href="${ICON}"><style>${STYLE}</style></head>
<body><main${kind}><div class="brand"><svg width="22" height="22" viewBox="0 0 22 22" fill="currentColor" aria-hidden="true">${MARK} stroke="currentColor" stroke-width="1.6"/></svg>${escape(loginText[locale].brand)}</div>
${body}</main></body></html>`;

/** Goes with every page. Chrome also holds the redirect after a press to form-action, so Google is named there. */
export async function pageHeaders(html: string): Promise<Record<string, string>> {
  const style = html && `style-src 'sha256-${btoa(String.fromCharCode(...await sha256(STYLE)))}'; img-src data:; form-action 'self' https://accounts.google.com; `;
  return { ...(html && { 'content-type': 'text/html; charset=utf-8' }), 'content-security-policy': `default-src 'none'; ${style}base-uri 'none'; frame-ancestors 'none'`,
    'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' };
}

export const loginPagePath = (path: string, explicit?: LoginLocale) => explicit ? `${path}?lang=${explicit}` : path;

export function confirmPage(locale: LoginLocale, { back, state, challenge }: { back: string; state: string; challenge: string }, explicit?: LoginLocale) {
  const { brand, confirmText, continueWithGoogle } = loginText[locale];
  return page(locale, brand, `<h1 class="host">${escape(new URL(back).host)}</h1>
<p>${escape(confirmText)}</p>
<form method="post" action="${loginPagePath('/google', explicit)}">${Object.entries({ return: back, state, challenge }).map(([name, value]) => `<input type="hidden" name="${name}" value="${escape(value)}">`).join('')}
<button class="google"><picture><source srcset="${googleDark}" media="(prefers-color-scheme:dark)"><img src="${googleLight}" width="20" height="20" alt=""></picture>${escape(continueWithGoogle)}</button></form>`);
}

export const messagePage = (locale: LoginLocale, title: string, text: string, link?: { href: string; label: string }) => page(locale, title, `<h1>${escape(title)}</h1>${text && `<p>${escape(text)}</p>`}${link ? `<a class="button" href="${escape(link.href)}">${escape(link.label)}</a>` : ''}`);

export function homePage(locale: LoginLocale, { href }: Contact, explicit?: LoginLocale) {
  const { brand, homeTitle, homeText, getAnthill, privacy, contact } = loginText[locale];
  return page(locale, brand, `<h1>${escape(homeTitle)}</h1>
<p>${escape(homeText)}</p>
<a class="button" href="${PROJECT}">${escape(getAnthill)}</a>
<nav><a href="${loginPagePath('/privacy', explicit)}">${escape(privacy.title)}</a><a href="${escape(href)}">${escape(contact)}</a></nav>`);
}

export function privacyPage(locale: LoginLocale, { href, label }: Contact, explicit?: LoginLocale) {
  const { brand, privacy, contact, homeLink } = loginText[locale];
  const link = `<a href="${escape(href)}">${escape(label)}</a>`;
  const en = loginText.en;
  // Keep the English notice that was included on the Korean page.
  const englishNotice = locale === 'ko' ? `<hr><section lang="en"><h1>${escape(en.privacy.title)}</h1>
<p>${escape(`${en.privacy.receivedText} ${en.privacy.useText}`)}</p>
<p>${escape(`${en.privacy.cookieText} ${en.privacy.logsText}`)}</p>
<p>${escape(en.contact)}: ${link}</p></section>
` : '';
  return page(locale, `${privacy.title} - ${brand}`, `<h1>${escape(privacy.title)}</h1>
<h2>${escape(privacy.received)}</h2><p>${escape(privacy.receivedText)}</p>
<h2>${escape(privacy.use)}</h2><p>${escape(privacy.useText)}</p>
<h2>${escape(privacy.cookies)}</h2><p>${escape(privacy.cookieText)}</p>
<h2>${escape(privacy.logs)}</h2><p>${escape(privacy.logsText)}</p>
<h2>${escape(contact)}</h2><p>${link}</p>
${englishNotice}<nav><a href="${loginPagePath('/', explicit)}">${escape(homeLink)}</a></nav>`, ' class="long"');
}

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tr, type AppLocale } from '@aflow/core';
import { ApiError } from './errors.ts';
import { requestLocale } from './language.ts';
import { runProcess } from './process.ts';

/** Prints a page with the browser engine macOS has. Its scripts stay off, and it may load nothing but what is in it. */
const script = `ObjC.import('AppKit');ObjC.import('WebKit');
function run([from,to,wide,tall,edge]){
  const w=Number(wide),h=Number(tall),m=Number(edge),frame=$.NSMakeRect(0,0,w,h);
  $.NSApplication.sharedApplication.setActivationPolicy(2);
  const conf=$.WKWebViewConfiguration.alloc.init;conf.defaultWebpagePreferences.allowsContentJavaScript=false;conf.websiteDataStore=$.WKWebsiteDataStore.nonPersistentDataStore;
  const view=$.WKWebView.alloc.initWithFrameConfiguration(frame,conf),wait=()=>$.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.04));
  view.loadHTMLStringBaseURL($.NSString.stringWithContentsOfFileEncodingError(from,4,$()),$());
  for(let i=0;i<400&&(i<4||view.loading);i++)wait();
  const window=$.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(frame,0,2,false);window.contentView=view;
  const info=$.NSPrintInfo.alloc.initWithDictionary($({}));
  info.paperSize=$.NSMakeSize(w,h);for(const side of ['topMargin','bottomMargin','leftMargin','rightMargin'])info[side]=m;
  info.orientation=w>h?1:0;info.horizontallyCentered=false;info.verticallyCentered=false;
  info.jobDisposition=$.NSPrintSaveJob;info.dictionary.setObjectForKey($.NSURL.fileURLWithPath(to),$.NSPrintJobSavingURL);
  const job=view.printOperationWithPrintInfo(info);job.showsPrintPanel=false;job.showsProgressPanel=false;job.view.setFrame(frame);
  job.runOperationModalForWindowDelegateDidRunSelectorContextInfo(window,$(),null,null);
  const files=$.NSFileManager.defaultManager;
  for(let i=0,last=-1;i<700;i++){wait();const about=files.attributesOfItemAtPathError(to,$()),size=about.isNil()?0:Number(ObjC.unwrap(about.objectForKey('NSFileSize')));if(size>0&&size===last)return 'ok';last=size;}
  return 'late';
}`;
const printPolicy = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:">';

/** Keep the print language on the document root and install the print policy before its contents. */
export function pdfHtml(html: string, locale: AppLocale = 'ko'): string {
  // A space is left where a tag was, so that what stood around it cannot close up into another.
  const clean = html.replace(/<(?:meta|base|link|object|embed|iframe|frame|form)\b[^<>]*>?/gi, ' ');
  const body = clean.replace(/^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>\s*/i, '');
  const root = /^(?:\s|<!--[\s\S]*?-->)*<html(?=\s|>)(?:[^"'<>]|"[^"]*"|'[^']*')*>/i.exec(body)?.[0];
  if (!root) return '<!doctype html><html lang="' + locale + '">' + printPolicy + body + '</html>';
  const attrs = root.replace(/^[\s\S]*?<html\b/i, '').replace(/"[^"]*"|'[^']*'/g, '""');
  const withLang = /\s+lang\s*=/i.test(attrs) ? root : root.replace(/>$/, ' lang="' + locale + '">');
  return '<!doctype html>' + withLang + printPolicy + body.slice(root.length);
}

export async function pdfOf(html: string, { width, height, margin, locale = requestLocale() }: { width: number; height: number; margin: number; locale?: AppLocale }, signal?: AbortSignal): Promise<Buffer> {
  if (process.platform !== 'darwin') throw new ApiError(501, tr(locale, '이 컴퓨터에서는 PDF를 만들 수 없습니다. 워드나 HTML로 저장해 주세요.'));
  const folder = await mkdtemp(join(tmpdir(), 'aflow-pdf-'));
  try {
    const from = join(folder, 'page.html'), to = join(folder, 'page.pdf');
    await writeFile(from, pdfHtml(html, locale));
    await runProcess(['/usr/bin/osascript', '-l', 'JavaScript', '-e', script, from, to, ...[width, height, margin].map(String)], { cwd: folder, timeoutMs: 45_000, signal });
    const bytes = await readFile(to).catch(() => undefined);
    // What counts is a whole file, however the printer took its leave.
    if (!bytes?.subarray(0, 5).equals(Buffer.from('%PDF-')) || !bytes.subarray(-32).includes('%%EOF')) throw new ApiError(500, tr(locale, 'PDF를 만들지 못했습니다. 다시 눌러 주세요.'));
    return bytes;
  } finally { await rm(folder, { recursive: true, force: true }); }
}

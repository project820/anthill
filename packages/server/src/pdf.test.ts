import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pdfHtml, pdfOf } from './pdf.ts';
import { withLocale } from './language.ts';

test('인쇄용 문서에서 결과 언어와 원문을 유지하고 먼저 인쇄 정책을 적용한다',()=>{
  const input='<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>原書</title></head><body><p>「現場」· 12,50 €</p></body></html>';
  const document=pdfHtml(input,'fr');
  assert.match(document,/^<!doctype html><html lang="zh-Hant">/);
  assert.match(document,/<title>原書<\/title>/);
  assert.match(document,/「現場」· 12,50 €/);
  assert.ok(document.indexOf('Content-Security-Policy')<document.indexOf('<title>'));
  assert.match(document,/default-src 'none'/);
  assert.equal(document.match(/<!doctype/gi)?.length,1);
});

test('인쇄 조각에는 기본 언어를 넣는다',()=>{
  assert.match(pdfHtml('<p>État</p>','fr'),/^<!doctype html><html lang="fr">.*<p>État<\/p><\/html>$/);
  assert.match(pdfHtml('<html><p>원문</p></html>'),/^<!doctype html><html lang="ko">/);
});

test('지원하지 않는 운영체제에서는 요청 언어로 PDF 안내를 준다',async()=>{
  const platform=Object.getOwnPropertyDescriptor(process,'platform')!;
  Object.defineProperty(process,'platform',{ ...platform, value:'linux' });
  try {
    await assert.rejects(withLocale('fr',()=>pdfOf('<p>État</p>',{width:200,height:200,margin:0})),{
      status:501,
      message:'Cet ordinateur ne peut pas créer de PDF. Enregistrez au format Word ou HTML.',
    });
  } finally {
    Object.defineProperty(process,'platform',platform);
  }
});

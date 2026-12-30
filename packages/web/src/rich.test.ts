import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blocksOf,flowOf,flowSvg,partsOf,piecesOf,sheetOf,withPageLanguage} from './rich.ts';
import {docxParts} from './office.ts';

const answer='1안이 좋습니다.\n\n- **비용:** 41,000원\n- **이동:** 15분\n\n## 일정\n\n1. 10:00 출발\n2. 점심\n\n## 비교\n\n| 곳 | 요금 | 메모 |\n| --- | ---: | --- |\n| <b>가 | 5,000원 | a\\|b |\n| 나 | 무료 | - |\n\n## 갈림\n\n```mermaid\nflowchart TD\n  A{"비가 #quot;오나#quot;?"}\n  B["실내"]\n  C["야외"]\n  A -->|"예"| B\n  A -->|"아니요"| C\n```\n\n## 출처\n\n- [안내](https://a.kr/b)';

test('정해진 문법의 도식을 읽어 그리고, 모르는 문법은 글로 남긴다',()=>{
  const flow=blocksOf(answer).find(b=>b.kind==='flow')!;
  assert.deepEqual([flow.nodes.map(n=>[n.text,n.decision]),flow.links.map(l=>l.when)],[[['비가 "오나"?',true],['실내',false],['야외',false]],['예','아니요']]);
  assert.match(flowSvg(flow),/^<svg [^>]+viewBox="0 0 \d+ \d+"/);
  assert.equal(flowOf('sequenceDiagram\n  A->>B: 안녕'),undefined);
  assert.equal(blocksOf('```mermaid\npie title 가\n```')[0].kind,'code');
  const back=flowSvg({nodes:[{id:'a',text:'<x>',decision:false},{id:'b',text:'나',decision:false}],links:[{from:'a',to:'b',when:''},{from:'b',to:'a',when:'다시'}]});
  assert.ok(back.includes('&lt;x&gt;')&&!back.includes('NaN'));
});
test('결론, 핵심 수치, 출처를 본문과 나눈다',()=>{
  const {lead,facts,sections,sources}=partsOf(answer);
  assert.deepEqual([lead,facts,sections.map(s=>s.title),sources],[['1안이 좋습니다.'],[['비용','41,000원'],['이동','15분']],['일정','비교','갈림'],['[안내](https://a.kr/b)']]);
});
test('문서와 인포그래픽은 글을 태그로 읽지 않고, 스크립트 없이 닫힌 문서가 된다',()=>{
  for(const look of ['page','poster'] as const){
    const {html,markup}=sheetOf('보드 & 나','제목 <script>',answer+'\n\n<img src=x onerror=1> [나쁨](javascript:1)',look);
    assert.ok(!/<script|<img|href="javascript/.test(html));
    assert.ok(html.includes('&lt;b&gt;가')&&html.includes('a|b')&&html.includes('href="https://a.kr/b"'));
    const open=[...markup.matchAll(/<(\/?)([a-z0-9]+)[^>]*?(\/?)>/gi)].reduce<string[]>((stack,[,end,tag,self])=>{if(end)assert.equal(stack.pop(),tag);else if(!self)stack.push(tag);return stack;},[]);
    assert.deepEqual(open,[]);
  }
  assert.match(sheetOf('','가',answer,'poster').html,/<i class="at">10:00<\/i><span>출발<\/span>/);
});
test('줄 안의 굵은 글씨, 코드, 주소만 바꾸고 나머지는 그대로 둔다',()=>{
  assert.deepEqual(piecesOf('**가** 3 * 4 `x` https://www.a.kr/b [c]'),[{kind:'bold',text:'가'},{kind:'text',text:' 3 * 4 '},{kind:'code',text:'x'},{kind:'text',text:' '},{kind:'link',text:'a.kr/b',href:'https://www.a.kr/b'},{kind:'text',text:' [c]'}]);
});

test('긴 인라인 코드 구분선 안의 짧은 백틱을 그대로 둔다',()=>{
  const code='echo `date` \\n';
  assert.deepEqual(piecesOf('Run ```'+code+'``` now'),[
    {kind:'text',text:'Run '},{kind:'code',text:code},{kind:'text',text:' now'},
  ]);
});

test('HTML과 PNG용 마크업이 같은 언어와 원문을 담는다',()=>{
  const text='第一章 · 한국어\n\n## 來源\n\n- [Référence](https://example.invalid/?q=原文&lang=繁體)';
  const made=sheetOf('原板','原題',text,'poster','', 'zh-Hant');
  assert.match(made.html,/<html lang="zh-Hant">/);
  assert.match(made.markup,/<div class="sheet poster" lang="zh-Hant">/);
  assert.match(made.css,/\.sheet:lang\(zh-Hant\)\{font-family:"PingFang TC".*line-break:strict/);
  assert.match(made.markup,/<footer><div>來源 · <a href="https:\/\/example.invalid\/\?q=原文&amp;lang=繁體"/);
  assert.match(made.markup,/第一章 · 한국어/);
  assert.match(made.markup,/由 Anthill 製作/);
});

test('인용과 함께 적힌 본문이 출처 절에서 빠지지 않는다',()=>{
  const {html}=sheetOf('','Document','## Sources\n\nConserver le texte.\n- https://example.invalid/','page','','fr');
  assert.match(html,/<h2>Sources<\/h2><p>Conserver le texte\.<\/p>/);
});

test('사용자가 명시한 HTML 언어와 원문 파일 내용을 보존한다',()=>{
  for(const root of ['<html lang>','<HTML LANG class="doc">','<html title="x lang" lang=>','<html lang="">']){
    assert.equal(withPageLanguage(root+'<body>原文</body></html>','es'),root+'<body>原文</body></html>');
  }
  const explicit='<!DOCTYPE html><html data-label="a > b" lang="ja"><head><title>原題</title></head><body>正文</body></html>';
  assert.equal(withPageLanguage(explicit,'fr'),explicit);
  const source='<!doctype html><!-- comment --><html data-label="x lang=es"><head><title>原題</title></head><body>正文</body></html>';
  assert.equal(withPageLanguage(source,'zh-Hans'),source.replace('x lang=es">','x lang=es" lang="zh-Hans">'));
  assert.equal(withPageLanguage('<p>État</p>','fr'),'<html lang="fr"><p>État</p></html>');
  const declared='<?xml version="1.0" encoding="utf-8"?>\n<!doctype html><html lang="es"><p>Año</p></html>';
  assert.equal(withPageLanguage(declared,'fr'),declared);
  assert.equal(withPageLanguage(declared.replace(' lang="es"',''),'fr'),declared.replace('"es"','"fr"'));
});

test('코드의 이스케이프와 일정 원문의 번호 및 시각을 보존한다',()=>{
  const command='printf "%s\\n\\n\\t" "원문"';
  const text=['12. 약 10:00 출발','17. 종료','','\x60\x60\x60sh',command,'\x60\x60\x60'].join('\n');
  const {markup}=sheetOf('','原題',text,'page','', 'ja');
  assert.match(markup,/<i class="at">약 10:00<\/i><span>출발<\/span>/);
  assert.match(markup,/<i>17<\/i><span>종료<\/span>/);
  assert.ok(markup.includes(command.replace(/"/g,'&quot;')));
});

test('코드 안의 짧은 구분선과 제목은 일반 글로 바뀌지 않는다',()=>{
  const ticks='\x60\x60\x60';
  for(const fence of [ticks+'\x60','~~~~']){
    const code=['text = """',ticks,'# heading','printf("\\n\\n\\t")','"""','    '+fence,'    print(text)'].join('\n');
    const blocks=blocksOf([fence+'python',code,fence,'## 次へ','Done'].join('\n'));
    assert.deepEqual(blocks.map(b=>b.kind),['code','head','text']);
    assert.deepEqual(blocks[0],{kind:'code',text:code});
  }
});

test('번호 목록 첫 줄의 코드와 다음 항목을 화면과 DOCX에서 구분한다',()=>{
  const code='   printf "%s\\n\\n\\t"  ';
  for(const end of ['\n','\r\n']){
    const text=['1. ~~~sh',code,'   ~~~','2. Done'].join(end);
    assert.deepEqual(blocksOf(text),[{kind:'item',mark:'1.',text:''},{kind:'code',text:code},{kind:'item',mark:'2.',text:'Done'}]);
    const xml=docxParts('Commands',text,'en').find(part=>part.name==='word/document.xml')?.text ?? '';
    assert.ok(xml.includes(code.replace(/"/g,'&quot;')));
    assert.match(xml,/<w:t[^>]*>1\.\s+<\/w:t>/);
    assert.match(xml,/<w:t[^>]*>Done<\/w:t>/);
  }
});

test('목록 안쪽의 들여쓴 닫는 펜스 뒤에도 새 코드 블록을 읽는다',()=>{
  const command='    printf "%s\\n\\t"  ', python='# heading\nprint("\\n\\n")';
  const text=['10. Run','    ```sh',command,'     ```','11. Done','', '```python',python,'```','## Next'].join('\n');
  assert.deepEqual(blocksOf(text),[
    {kind:'item',mark:'10.',text:'Run'}, {kind:'code',text:command}, {kind:'item',mark:'11.',text:'Done'},
    {kind:'code',text:python}, {kind:'head',text:'Next',level:2},
  ]);
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {answerText,appLocales,workOfOutput,type FilesWork,type SlidesWork,type TableWork} from '@aflow/core';
import {chartSvg} from './chartArt.ts';
import {csvOf,csvRows,docxOf,docxParts,pptxOf,pptxParts,realFile,xlsxOf,xlsxParts} from './office.ts';
import {closing,guarded} from './pageGuard.ts';
import {deckArt,slideDocument,slideMarkup} from './slideArt.ts';

const nasty='<b>&"\u0007=1+1';
const table=workOfOutput({title:'값/표',about:'',columns:[{name:nasty,unit:''},{name:'값',unit:'원'},{name:'해',unit:''}],rows:[['=HYPERLINK("x")','1200','2026'],['가,나','-3.5','010'],['-','없음','']],chart:{kind:'bar',label:0,values:[1]},sources:[]},'table') as TableWork;
const slides=workOfOutput({title:'발표',about:'',accent:'#ffe08a',slides:[{title:nasty,points:['부제'],big:'',columns:[],rows:[],note:nasty},{title:'긴 표',points:['한 줄'],big:'42%',columns:['가','나'],rows:Array.from({length:12},(_,i)=>['줄'+i,'값이 조금 긴 칸 '.repeat(4)]),note:''}],sources:[{title:'곳',url:'https://a.b/?x=1&y=2'}]},'slides') as SlidesWork;
/** Enough of a parser to know that every tag closes in order and nothing raw is left between them. */
function wellFormed(name:string,text:string){
  const open:string[]=[];
  for(const [,end,tag,rest] of text.matchAll(/<(\/?)([A-Za-z][\w:]*)((?:\s+[\w:]+="[^"<]*")*\s*\/?)>/g)){if(end)assert.equal(open.pop(),tag,name);else if(!rest.endsWith('/'))open.push(tag);}
  assert.deepEqual(open,[],name);
  const bare=text.replace(/<(\/?)([A-Za-z][\w:]*)((?:\s+[\w:]+="[^"<]*")*\s*\/?)>/g,'');
  assert.doesNotMatch(bare,/<|&(?!amp;|lt;|gt;|quot;)|[\u0000-\u0008]/,name);
}

test('저장한 문서는 글을 글로만 담고, 가리키는 부분이 모두 들어 있다',()=>{
  for(const parts of [xlsxParts(table),docxParts(nasty,'# 제목\n\n| 가 | 나 |\n| --- | --- |\n| <x> | 1 |\n\n- [곳](https://a.b/?x=1&y=2)\n\n**굵게** & 끝'),pptxParts(slides)]){
    const names=new Set(parts.map(p=>p.name));
    for(const {name,text} of parts){
      wellFormed(name,text);
      if(!name.endsWith('.rels'))continue;
      const home=name.replace(/_rels\/[^/]+$/,'');
      for(const [,target,mode] of text.matchAll(/Target="([^"]+)"( TargetMode="External")?/g))if(!mode)assert.ok(names.has(new URL(target,'x://x/'+home).pathname.slice(1)),name+' → '+target);
    }
    for(const [,part] of parts[0].text.matchAll(/PartName="\/([^"]+)"/g))assert.ok(names.has(part),part);
  }
  const sheet=xlsxParts(table).find(p=>p.name.endsWith('sheet1.xml'))!.text;
  assert.doesNotMatch(sheet,/<f>/);
  assert.match(sheet,/<v>1200<\/v>/);
  // 앞이 0인 번호는 숫자로 바꾸지 않는다.
  assert.match(sheet,/>010</);
});

test('CSV의 칸은 수식으로 실행되지 않는다',()=>{
  const rows=csvOf(table).slice(1).split('\r\n');
  assert.deepEqual(rows.slice(1),['"\'=HYPERLINK(""x"")",1200,2026','"가,나",-3.5,010','-,없음,']);
});

test('슬라이드는 화면과 파일이 같은 자리에 그리고 칸을 벗어나지 않는다',()=>{
  const art=deckArt(slides);
  assert.equal(art.length,3);
  for(const {parts} of art)for(const p of parts)assert.ok(p.x>=0&&p.y>=0&&p.x+p.w<=1280&&p.y+p.h<=721,JSON.stringify(p).slice(0,120));
  assert.doesNotMatch(slideMarkup(art[0]),/<b>/);
  // 밝은 강조색 위에서는 어두운 글자를 쓴다.
  assert.equal(art[0].parts.find(p=>p.kind==='text')!.kind==='text'&&(art[0].parts[1] as {color:string}).color,'#14171f');
});

test('화면의 규칙은 화면이 쓴 어떤 글보다 앞에 온다',()=>{
  for(const html of ['<!-- <head> --><!DOCTYPE html><html><head><title>x</title></head></html>','<p>조각</p>'])for(const made of [guarded(html),closing(html)]){
    assert.ok(made.indexOf('Content-Security-Policy')<made.indexOf(html.includes('title')?'<title>':'<p>'));
    assert.match(made,/default-src 'none'/);
    assert.equal(made.match(/<!doctype/gi)!.length,1);
  }
  assert.doesNotMatch(closing('<p/>'),/postMessage/);
});

test('차트는 표의 숫자만 그리고, 빠진 줄을 알린다',()=>{
  const svg=chartSvg(table);
  assert.match(svg,/1,200/);
  assert.match(svg,/숫자가 없는 1줄은 뺐습니다/);
  assert.doesNotMatch(svg,/=HYPERLINK\("x"\)/);
  for(const kind of ['line','pie'] as const)assert.doesNotMatch(chartSvg({...table,chart:{kind,label:0,values:[1]}}),/NaN|undefined/);
});


/** Anthill stores these entries without compression. Check their headers and read the actual bytes. */
async function unpack(blob:Blob){
  const bytes=Buffer.from(await blob.arrayBuffer()),files=new Map<string,string>();
  let at=0;
  for(;bytes.readUInt32LE(at)===0x04034b50;){
    assert.equal(bytes.readUInt16LE(at+6),0x800,'UTF-8 ZIP names');
    assert.equal(bytes.readUInt16LE(at+8),0,'stored ZIP entry');
    const size=bytes.readUInt32LE(at+18),nameSize=bytes.readUInt16LE(at+26),extra=bytes.readUInt16LE(at+28);
    const name=bytes.toString('utf8',at+30,at+30+nameSize),start=at+30+nameSize+extra;
    const xml=bytes.toString('utf8',start,start+size).replace(/^<\?xml[^>]+>\n/,'');
    wellFormed(name,xml);
    files.set(name,xml);
    at=start+size;
  }
  assert.equal(bytes.readUInt32LE(at),0x02014b50,'ZIP central directory');
  const end=bytes.length-22;
  assert.equal(bytes.readUInt32LE(end),0x06054b50,'ZIP end record');
  assert.equal(bytes.readUInt16LE(end+10),files.size);
  assert.equal(bytes.readUInt32LE(end+16),at);
  return (name:string)=>{assert.ok(files.has(name),name);return files.get(name)!;};
}

const cases={
  ko:['ko-KR',/Apple SD Gothic Neo|맑은 고딕/,'출처'],
  en:['en-US',/Arial/,'Sources'],
  ja:['ja-JP',/Hiragino Sans|Yu Gothic/,'出典'],
  'zh-Hans':['zh-CN',/PingFang SC|Microsoft YaHei/,'来源'],
  'zh-Hant':['zh-TW',/PingFang TC|Microsoft JhengHei/,'來源'],
  es:['es-ES',/Arial/,'Fuentes'],
  fr:['fr-FR',/Arial/,'Sources'],
} as const;

const noPdf=async()=>{throw new Error('unexpected PDF');};
async function wordDocument(text:string):Promise<string>{
  const parts=await unpack(await realFile('notes.docx',text,noPdf,'fr'));
  return parts('word/document.xml');
}

test('코드만 있는 Word 파일에서 구분선과 코드 원문을 보존한다',async()=>{
  for(const end of ['\n','\r\n']){
    const source=['```python','# heading','print("\\n\\n")','```'].join(end);
    const work=workOfOutput({files:[{path:'notes.docx',text:source}]},'files') as FilesWork;
    const text=work.files[0].text;
    const xml=await wordDocument(text);
    assert.equal(text,source);
    assert.match(xml,/Menlo[^>]*.*># heading<.*>print\(&quot;\\n\\n&quot;\)</);
    assert.match(xml,/<w:pStyle w:val="Title"\/>.*>notes</);
    assert.doesNotMatch(xml,/<w:pStyle w:val="Heading1"\/>/);
  }
});

test('Word 문서 제목으로 코드 주석이나 본문 중간 제목을 쓰지 않는다',async()=>{
  const xml=await wordDocument(['```sh','# heading','```','','# Section','', '```sh','echo done','```'].join('\r\n'));
  assert.match(xml,/<w:pStyle w:val="Title"\/>.*?>notes</);
  assert.equal((xml.match(/># heading</g)??[]).length,1);
  assert.equal((xml.match(/>Section</g)??[]).length,1);
  const explicit=await wordDocument('# Titre\r\n\r\n```sh\r\n# heading\r\n```');
  assert.match(explicit,/<w:pStyle w:val="Title"\/>.*?>Titre</);
  assert.equal((explicit.match(/>Titre</g)??[]).length,1);
});

test('Word 파일의 긴 인라인 코드 안에 백틱을 보존한다',async()=>{
  const xml=await wordDocument('Run ```echo `date` today``` now');
  assert.match(xml,/Menlo[^>]*.*>echo `date` today<\/w:t>/);
  assert.doesNotMatch(xml,/``/);
});

test('구조화한 목록과 순서의 여러 줄 코드를 Word에 담는다',async()=>{
  for(const kind of ['list','steps']){
    const item=['~~~sh','# heading','','cat <<EOF','1. literal text','EOF','printf "%s\\n\\n\\t"  ','~~~'].join('\r\n');
    const text=answerText({blocks:[{kind,items:[item,'Done']}]})!;
    const xml=await wordDocument(text);
    assert.match(xml,/Menlo[^>]*.*># heading<.*>1\. literal text<.*>printf &quot;%s\\n\\n\\t&quot;  <.*>Done</);
    if(kind==='steps')assert.match(xml,/>1\.\s+</);
  }
});

for(const locale of appLocales)test('내보낸 Word, Excel, PowerPoint를 압축에서 읽는다 · '+locale,async()=>{
  const [lang,face,sources]=cases[locale];
  const title='원문 · 測試 · français', note='日程\t09:30\nÉchéance — 35 %';
  const url='https://example.invalid/documento?edición=現場&referencia=abcde123456789012345678901234567890123456789012345678900123';
  const reference={title:'출처 그대로 · Référence',url},cmd='printf "%s\\n\\n\\t" "원문 檔案"';
  const work={...slides,title,slides:[{...slides.slides[0],title,note}],sources:[reference]};
  const grid:TableWork={...table,title,columns:[{name:'기재액',unit:'EUR'},{name:'Identifiant',unit:''}],
    rows:[['2500','010'],['12,50 €','2026'],['−27,00','備考'],['=1+1','12,50']],sources:[reference]};
  const text=['| 金額 (EUR) | 日付 |','| --- | --- |','| 12,50 € | 2026-12-30 |','','\x60\x60\x60sh',cmd,'\x60\x60\x60'].join('\n');
  const [word,book,deck]=await Promise.all([
    unpack(docxOf(title,text,locale)),unpack(xlsxOf(grid,locale)),unpack(pptxOf(work,locale)),
  ]);
  for(const part of [word,book,deck]){
    assert.ok(part('docProps/core.xml').includes('<dc:language>'+locale+'</dc:language>'));
    assert.match(part('_rels/.rels'),/metadata\/core-properties/);
  }
  assert.ok(word('word/styles.xml').includes('w:val="'+lang+'"'));
  assert.match(word('word/styles.xml'),face);
  assert.ok(word('word/document.xml').includes(cmd.replace(/"/g,'&quot;')));
  assert.match(word('word/document.xml'),/12,50 €/);
  assert.match(word('word/document.xml'),/2026-12-30/);
  assert.match(book('xl/styles.xml'),face);
  assert.ok(book('xl/workbook.xml').includes('name="'+sources+'"'));
  assert.match(book('xl/worksheets/sheet1.xml'),/>2500<.*>010<.*>12,50 €<.*>−27,00<.*>=1\+1<.*>12,50</);
  assert.match(book('xl/worksheets/sheet1.xml'),/기재액 \(EUR\)/);
  assert.doesNotMatch(book('xl/worksheets/sheet1.xml'),/<f>/);
  assert.match(book('xl/worksheets/sheet2.xml'),/출처 그대로 · Référence/);
  assert.ok(book('xl/worksheets/sheet2.xml').includes(url.replace('&','&amp;')));
  assert.ok(deck('ppt/slides/slide1.xml').includes('lang="'+lang+'"'));
  assert.match(deck('ppt/slides/slide1.xml'),face);
  assert.match(deck('ppt/slides/slide1.xml'),/원문 · 測試 · français/);
  assert.match(deck('ppt/notesSlides/notesSlide1.xml'),/日程\t09:30<\/a:t><\/a:r><a:br\/>.*Échéance — 35 %/);
  assert.ok(deck('ppt/slides/slide2.xml').includes('<a:t>'+sources+'</a:t>'));
  assert.ok(deck('ppt/slides/slide2.xml').includes(url.replace('&','&amp;')));
  assert.deepEqual(csvRows(csvOf(grid).slice(1)).slice(1,4),grid.rows.slice(0,3));

  const pdfInput=slideDocument(work,locale);
  assert.ok(pdfInput.includes('<html lang="'+locale+'">'));
  assert.ok(pdfInput.includes('<div class="aslide" lang="'+locale+'"'));
  assert.ok(pdfInput.includes(url.replace('&','&amp;')));
});

test('파일로 받은 PDF 입력에 실행 언어를 넣고 표기와 인용을 보존한다',async()=>{
  const body='# 원제 · 記録\n\n「現場メモ」 40,000원 · 12,50 €';
  const mockPdf=new Blob(['%PDF-1.7\n%%EOF'],{type:'application/pdf'});
  const saved=await realFile('données/原書.pdf',body,async html=>{
    assert.match(html,/<html lang="zh-Hant">/);
    assert.match(html,/PingFang TC/);
    assert.match(html,/원제 · 記録/);
    assert.match(html,/「現場メモ」 40,000원 · 12,50 €/);
    return mockPdf;
  },'zh-Hant');
  assert.equal(saved,mockPdf);
  const original='printf "%s\\n" "État — 原文"';
  const attachment=await realFile('données/原書.sh',original,async()=>{throw new Error('unexpected PDF');},'fr');
  assert.equal(await attachment.text(),original);
});

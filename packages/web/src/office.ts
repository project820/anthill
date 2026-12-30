import {headsOf,localeTag,numberIn,tr,type AppLocale,type SlidesWork,type TableWork} from '@aflow/core';
import {zipOf} from './cardArt.ts';
import {blocksOf,piecesOf,sheetOf} from './rich.ts';
import {SLIDE_H,SLIDE_W,deckArt,type SlidePart} from './slideArt.ts';

/*
 * Files other programs open. Each is a packet of plain XML, written here in the smallest form that Word, Excel and
 * PowerPoint accept. Words from a model only ever become text: never a formula, a field or a macro.
 */
const xml=(text:string)=>text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]!);
const top='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS='http://schemas.openxmlformats.org/',REL=NS+'officeDocument/2006/relationships',PKG=NS+'package/2006/';
const eastAsianFonts={
  ko:['ko-KR','Apple SD Gothic Neo','맑은 고딕'],
  ja:['ja-JP','Hiragino Sans','Yu Gothic'],
  'zh-Hans':['zh-CN','PingFang SC','Microsoft YaHei'],
  'zh-Hant':['zh-TW','PingFang TC','Microsoft JhengHei'],
} as const;
function officeLanguage(locale:AppLocale){
  const east=locale==='ko'||locale==='ja'||locale==='zh-Hans'||locale==='zh-Hant'?eastAsianFonts[locale]:undefined;
  const mac=/Mac|iPhone|iPad/.test(globalThis.navigator?.platform??'');
  return {lang:east?.[0]??localeTag(locale),latin:'Arial',eastAsia:east?.[mac?1:2]??'Arial',cjk:!!east};
}
const coreType='<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>';
const coreProps=(locale:AppLocale)=>({name:'docProps/core.xml',text:'<cp:coreProperties xmlns:cp="'+PKG+'metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:language>'+locale+'</dc:language></cp:coreProperties>'});
export type OfficePart={name:string;text:string};
const pack=(parts:OfficePart[],type:string)=>new Blob([zipOf(parts.map(({name,text})=>({name,bytes:new TextEncoder().encode(top+text)})))],{type});
const types=(list:[string,string][],extra='')=>({name:'[Content_Types].xml',text:'<Types xmlns="'+PKG+'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+extra+
  list.map(([part,type])=>'<Override PartName="/'+part+'" ContentType="application/vnd.openxmlformats-officedocument.'+type+'+xml"/>').join('')+'</Types>'});
const rels=(name:string,list:[string,string,boolean?][])=>({name,text:'<Relationships xmlns="'+PKG+'relationships">'+list.map(([type,target,out],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+(type==='core-properties'?PKG+'metadata/':REL+'/')+type+'" Target="'+xml(target)+'"'+(out?' TargetMode="External"':'')+'/>').join('')+'</Relationships>'});

const packageRels=(document:string)=>rels('_rels/.rels',[['officeDocument',document],['core-properties','docProps/core.xml']]);

// ---------------- Excel ----------------
const letters=(n:number):string=>n<26?String.fromCharCode(65+n):letters(Math.floor(n/26)-1)+String.fromCharCode(65+n%26);
/** A number only where the whole cell is one. "약 3만" keeps its words. */
const exact=(text:string,locale:AppLocale)=>{
  // Keep locale-specific punctuation as written when it could mean a different number.
  const canonical=locale==='fr'||locale==='es'?/^-?\d+(?:\.\d+)?$/:/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
  if(!canonical.test(text)||/^-?0[\d,]/.test(text)||text.replace(/\D/g,'').length>15)return;
  if(locale==='es'&&/^-?[1-9]\d{0,2}\.\d{3}$/.test(text))return;
  return numberIn(text);
};
export interface BookSheet {name:string;rows:string[][];units?:string[]}
export function xlsxParts(work:TableWork,runLocale:AppLocale='ko'):OfficePart[]{
  const locale=work.locale??runLocale;
  return bookParts([{name:work.title||tr(locale,'표'),rows:[headsOf(work.columns),...work.rows],units:work.columns.map(c=>c.unit)},...(work.sources.length?[{name:tr(locale,'출처'),rows:[[tr(locale,'제목'),tr(locale,'주소')],...work.sources.map(s=>[s.title,s.url])]}]:[])],locale);
}
export function bookParts(given:BookSheet[],locale:AppLocale='ko'):OfficePart[]{
  const face=officeLanguage(locale).eastAsia;
  const width=(text:string)=>[...text].reduce((n,c)=>n+(c.charCodeAt(0)>0x2e7f?2:1.1),0);
  const cell=(text:string,r:number,c:number,unit='')=>{const at=letters(c)+(r+1),n=r?exact(text,locale):undefined;return n!==undefined?'<c r="'+at+'"'+(Number.isInteger(n)&&(!!unit||text.includes(',')||Math.abs(n)>=1e4)?' s="2"':'')+'><v>'+n+'</v></c>':'<c r="'+at+'" t="inlineStr" s="'+(r?3:1)+'"><is><t xml:space="preserve">'+xml(text.slice(0,32000))+'</t></is></c>';};
  const sheet=(rows:string[][],cols:number[],units:string[]=[])=>'<worksheet xmlns="'+NS+'spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+cols.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+
    rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((text,c)=>cell(text,r,c,units[c])).join('')+'</row>').join('')+'</sheetData><autoFilter ref="A1:'+letters(rows[0].length-1)+rows.length+'"/></worksheet>';
  const used=new Set<string>(),sheets=given.map(({name,rows,units},i)=>{
    const cols=Math.max(1,...rows.map(r=>r.length)),even=(rows.length?rows:[['']]).map(r=>Array.from({length:cols},(_,c)=>r[c]??''));
    const plain=name.replace(/[\\/?*[\]:]/g,' ').trim().slice(0,28)||tr(locale,'시트 {0}',i+1);let title=plain;
    for(let n=2;used.has(title.toLowerCase());n++)title=plain+' '+n;
    used.add(title.toLowerCase());
    return {name:title,text:sheet(even,Array.from({length:cols},(_,c)=>Math.round(Math.min(60,Math.max(8,...even.map(r=>width(r[c])))+3))),units)};
  });
  return [
    types([['xl/workbook.xml','spreadsheetml.sheet.main'],['xl/styles.xml','spreadsheetml.styles'],...sheets.map((_,i):[string,string]=>['xl/worksheets/sheet'+(i+1)+'.xml','spreadsheetml.worksheet'])],coreType),
    packageRels('xl/workbook.xml'),
    coreProps(locale),
    {name:'xl/workbook.xml',text:'<workbook xmlns="'+NS+'spreadsheetml/2006/main" xmlns:r="'+REL+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+xml(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>'},
    rels('xl/_rels/workbook.xml.rels',[...sheets.map((_,i):[string,string]=>['worksheet','worksheets/sheet'+(i+1)+'.xml']),['styles','styles.xml']]),
    {name:'xl/styles.xml',text:'<styleSheet xmlns="'+NS+'spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="'+face+'"/></font><font><b/><sz val="11"/><name val="'+face+'"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEAF0F8"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>'+
      '<cellXfs count="4"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="3" applyNumberFormat="1"/><xf applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'},
    ...sheets.map((s,i)=>({name:'xl/worksheets/sheet'+(i+1)+'.xml',text:s.text})),
  ];
}
export const xlsxOf=(work:TableWork,locale:AppLocale='ko')=>pack(xlsxParts(work,locale),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
/** A cell that a spreadsheet would run as a formula is kept as words. */
export const csvOf=(work:TableWork)=>'\ufeff'+[headsOf(work.columns),...work.rows].map(row=>row.map(text=>{const safe=/^[=+\-@\t\r]./.test(text)&&numberIn(text)===undefined?"'"+text:text;return /[",\r\n]/.test(safe)?'"'+safe.replace(/"/g,'""')+'"':safe;}).join(',')).join('\r\n');

// ---------------- Word ----------------
export function docxParts(title:string,text:string,locale:AppLocale='ko'):OfficePart[]{
  const {lang,latin,eastAsia,cjk}=officeLanguage(locale);
  const links:string[]=[],W=NS+'wordprocessingml/2006/main';
  const run=(words:string,look='')=>'<w:r>'+(look&&'<w:rPr>'+look+'</w:rPr>')+words.split(/(\t|\r?\n)/).map(part=>part==='\t'?'<w:tab/>':/\n/.test(part)?'<w:br/>':'<w:t xml:space="preserve">'+xml(part)+'</w:t>').join('')+'</w:r>';
  const inline=(line:string)=>piecesOf(line).map(p=>p.kind==='link'?'<w:hyperlink r:id="rId'+(links.push(p.href)+1)+'">'+run(p.text,'<w:color w:val="1F5FBF"/><w:u w:val="single"/>')+'</w:hyperlink>':run(p.text,p.kind==='bold'?'<w:b/>':p.kind==='code'?'<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo"/>':'')).join('');
  const para=(inside:string,look='')=>'<w:p>'+(look&&'<w:pPr>'+look+'</w:pPr>')+inside+'</w:p>';
  const table=(rows:string[][])=>{const cols=Math.max(...rows.map(r=>r.length)),each=Math.floor(9360/cols);return '<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>'+['top','left','bottom','right','insideH','insideV'].map(s=>'<w:'+s+' w:val="single" w:sz="4" w:space="0" w:color="C9D0DB"/>').join('')+'</w:tblBorders><w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>'+Array(cols).fill('<w:gridCol w:w="'+each+'"/>').join('')+'</w:tblGrid>'+
    rows.map((row,i)=>'<w:tr>'+(i?'':'<w:trPr><w:tblHeader/></w:trPr>')+Array.from({length:cols},(_,c)=>'<w:tc><w:tcPr><w:tcW w:w="'+each+'" w:type="dxa"/>'+(i?'':'<w:shd w:val="clear" w:color="auto" w:fill="EAF0F8"/>')+'</w:tcPr>'+para(i?inline(row[c]??''):run(row[c]??'','<w:b/>'),'<w:spacing w:after="0"/>')+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>'+para('');};
  const body=[para(run(title),'<w:pStyle w:val="Title"/>'),...blocksOf(text).map(b=>{
    if(b.kind==='table')return table(b.rows);
    if(b.kind==='flow'){const name=new Map(b.nodes.map(n=>[n.id,n.text]));return b.links.map(l=>para(run((name.get(l.from)??'')+' → '+(name.get(l.to)??'')+(l.when?' ('+l.when+')':'')),'<w:ind w:left="360"/>')).join('');}
    if(b.kind==='head')return para(inline(b.text),'<w:pStyle w:val="Heading'+Math.min(3,Math.max(1,(b.level??2)-1))+'"/>');
    if(b.kind==='code')return b.text.split('\n').map(line=>para(run(line,'<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo"/><w:sz w:val="18"/>'),'<w:shd w:val="clear" w:color="auto" w:fill="F3F5F8"/><w:spacing w:after="0"/>')).join('')+para('');
    if(b.kind==='item')return para(run((b.mark??'•')+'\u00a0 ')+inline(b.text),'<w:spacing w:after="60"/><w:ind w:left="400" w:hanging="300"/>');
    return para(inline(b.text));
  })].join('');
  const heading=(id:string,name:string,size:number)=>'<w:style w:type="paragraph" w:styleId="'+id+'"><w:name w:val="'+name+'"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="'+(id==='Title'?0:300)+'" w:after="'+(id==='Title'?240:100)+'"/>'+(id==='Title'?'':'<w:outlineLvl w:val="'+(Number(id.at(-1))-1)+'"/>')+'</w:pPr><w:rPr><w:b/><w:sz w:val="'+size+'"/></w:rPr></w:style>';
  return [
    types([['word/document.xml','wordprocessingml.document.main'],['word/styles.xml','wordprocessingml.styles']],coreType),
    packageRels('word/document.xml'),
    coreProps(locale),
    {name:'word/document.xml',text:'<w:document xmlns:w="'+W+'" xmlns:r="'+REL+'"><w:body>'+body+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1304" w:right="1273" w:bottom="1304" w:left="1273" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'},
    rels('word/_rels/document.xml.rels',[['styles','styles.xml'],...links.map((href):[string,string,boolean]=>['hyperlink',href,true])]),
    {name:'word/styles.xml',text:'<w:styles xmlns:w="'+W+'"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="'+latin+'" w:hAnsi="'+latin+'" w:eastAsia="'+eastAsia+'" w:cs="'+latin+'"/><w:sz w:val="21"/><w:lang w:val="'+lang+'"'+(cjk?' w:eastAsia="'+lang+'"':'')+'/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>'+(cjk?'<w:kinsoku/>':'')+'<w:spacing w:after="120" w:line="312" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'+heading('Title','Title',40)+heading('Heading1','heading 1',28)+heading('Heading2','heading 2',24)+heading('Heading3','heading 3',22)+'</w:styles>'},
  ];
}
export const docxOf=(title:string,text:string,locale:AppLocale='ko')=>pack(docxParts(title,text,locale),'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

// ---------------- PowerPoint ----------------
const emu=(px:number)=>Math.round(px*9525),hex=(color:string)=>color.slice(1).toUpperCase(),A=NS+'drawingml/2006/main',P=NS+'presentationml/2006/main';
const spaces='xmlns:a="'+A+'" xmlns:r="'+REL+'" xmlns:p="'+P+'"';
const fill=(color:string)=>'<a:solidFill><a:srgbClr val="'+hex(color)+'"/></a:solidFill>';
type OfficeLanguage=ReturnType<typeof officeLanguage>;
const font=({latin,eastAsia}:OfficeLanguage)=>'<a:latin typeface="'+latin+'"/><a:ea typeface="'+eastAsia+'"/>';
const chars=(language:OfficeLanguage,size?:number,color?:string,bold=false)=>'<a:rPr lang="'+language.lang+'"'+(size===undefined?'':' sz="'+Math.round(size*75)+'"')+(bold?' b="1"':'')+'>'+(color?fill(color):'')+font(language)+'</a:rPr>';
const slideRuns=(text:string,style:string)=>text.split(/\r?\n/).map(line=>'<a:r>'+style+'<a:t>'+xml(line)+'</a:t></a:r>').join('<a:br/>');
const bodyBox=(inset=0)=>'<a:bodyPr wrap="square" lIns="'+inset+'" tIns="'+inset+'" rIns="'+inset+'" bIns="'+inset+'"><a:normAutofit/></a:bodyPr><a:lstStyle/>';
function shape(p:SlidePart,id:number,title:boolean,locale:AppLocale,language:OfficeLanguage){
  const paragraphBreaks=language.cjk?' eaLnBrk="1" latinLnBrk="0"':' latinLnBrk="0"';
  const place='<a:off x="'+emu(p.x)+'" y="'+emu(p.y)+'"/><a:ext cx="'+emu(p.w)+'" cy="'+emu(p.h)+'"/>';
  if(p.kind==='table'){
    const each=emu(p.w/p.head.length),cell=(text:string,head:boolean)=>'<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr'+paragraphBreaks+'/>'+slideRuns(text,chars(language,p.size,'#14171f',head))+'</a:p></a:txBody><a:tcPr anchor="ctr"><a:lnL w="0"><a:noFill/></a:lnL><a:lnR w="0"><a:noFill/></a:lnR><a:lnT w="0"><a:noFill/></a:lnT><a:lnB w="'+(head?28575:9525)+'">'+fill(head?p.accent:'#dfe3ea')+'</a:lnB><a:noFill/></a:tcPr></a:tc>';
    const tall=emu(p.h/(p.rows.length+1));
    return '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="'+id+'" name="'+xml(tr(locale,'표'))+' '+id+'"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm>'+place+'</p:xfrm><a:graphic><a:graphicData uri="'+NS+'drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>'+p.head.map(()=>'<a:gridCol w="'+each+'"/>').join('')+'</a:tblGrid>'+
      [p.head,...p.rows].map((row,i)=>'<a:tr h="'+tall+'">'+row.map(text=>cell(text,!i)).join('')+'</a:tr>').join('')+'</a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
  }
  const look='<p:spPr><a:xfrm>'+place+'</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'+(p.kind==='box'?fill(p.fill):'<a:noFill/>')+'<a:ln><a:noFill/></a:ln></p:spPr>';
  const words=p.kind==='box'?'<a:p><a:endParaRPr lang="'+language.lang+'"/></a:p>':p.lines.map((line,i)=>'<a:p><a:pPr'+paragraphBreaks+(p.dots?' marL="'+emu(p.size*1.1)+'" indent="-'+emu(p.size*1.1)+'"':'')+(p.right?' algn="r"':'')+'><a:lnSpc><a:spcPct val="'+(p.bold?100000:115000)+'"/></a:lnSpc>'+(i&&p.dots?'<a:spcBef><a:spcPts val="'+Math.round(p.size*30)+'"/></a:spcBef>':'')+(p.dots?'<a:buClr><a:srgbClr val="'+hex(p.dots)+'"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/>':'<a:buNone/>')+'</a:pPr>'+slideRuns(line,chars(language,p.size,p.color,p.bold))+'</a:p>').join('');
  return '<p:sp><p:nvSpPr><p:cNvPr id="'+id+'" name="'+xml(tr(locale,title?'제목':p.kind==='box'?'선':'글'))+' '+id+'"/><p:cNvSpPr/><p:nvPr>'+(title?'<p:ph type="title"/>':'')+'</p:nvPr></p:nvSpPr>'+look+'<p:txBody>'+bodyBox()+words+'</p:txBody></p:sp>';
}
const tree=(inside:string)=>'<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'+inside+'</p:spTree>';
const holder=(type:string,at:[number,number,number,number],idx='')=>'<p:sp><p:nvSpPr><p:cNvPr id="'+(type==='sldImg'?2:3)+'" name="'+type+'"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="'+type+'"'+idx+'/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="'+at[0]+'" y="'+at[1]+'"/><a:ext cx="'+at[2]+'" cy="'+at[3]+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>';
const theme=(accent:string,language:OfficeLanguage)=>'<a:theme xmlns:a="'+A+'" name="Anthill"><a:themeElements><a:clrScheme name="Anthill"><a:dk1><a:srgbClr val="14171F"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="4A5160"/></a:dk2><a:lt2><a:srgbClr val="EEF1F6"/></a:lt2>'+[1,2,3,4,5,6].map(i=>'<a:accent'+i+'><a:srgbClr val="'+(i===1?hex(accent):['14808C','C2683C','7A5BC0','3E8E4F','B0843A'][i-2])+'"/></a:accent'+i+'>').join('')+'<a:hlink><a:srgbClr val="1F5FBF"/></a:hlink><a:folHlink><a:srgbClr val="7A5BC0"/></a:folHlink></a:clrScheme><a:fontScheme name="Anthill"><a:majorFont>'+font(language)+'<a:cs typeface=""/></a:majorFont><a:minorFont>'+font(language)+'<a:cs typeface=""/></a:minorFont></a:fontScheme>'+
  '<a:fmtScheme name="Office"><a:fillStyleLst>'+'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)+'</a:fillStyleLst><a:lnStyleLst>'+'<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3)+'</a:lnStyleLst><a:effectStyleLst>'+'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)+'</a:effectStyleLst><a:bgFillStyleLst>'+'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)+'</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
const colors='<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
export function pptxParts(work:SlidesWork,runLocale:AppLocale='ko'):OfficePart[]{
  const locale=work.locale??runLocale,language=officeLanguage(locale),title=tr(locale,'제목');
  const slides=deckArt(work,locale),n=slides.length,numbers=slides.map((_,i)=>i+1);
  return [
    types([['ppt/presentation.xml','presentationml.presentation.main'],['ppt/slideMasters/slideMaster1.xml','presentationml.slideMaster'],['ppt/slideLayouts/slideLayout1.xml','presentationml.slideLayout'],['ppt/notesMasters/notesMaster1.xml','presentationml.notesMaster'],['ppt/theme/theme1.xml','theme'],['ppt/theme/theme2.xml','theme'],
      ...numbers.flatMap((i):[string,string][]=>[['ppt/slides/slide'+i+'.xml','presentationml.slide'],['ppt/notesSlides/notesSlide'+i+'.xml','presentationml.notesSlide']])],coreType),
    packageRels('ppt/presentation.xml'),
    coreProps(locale),
    {name:'ppt/presentation.xml',text:'<p:presentation '+spaces+'><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId'+(n+1)+'"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId'+(n+2)+'"/></p:notesMasterIdLst><p:sldIdLst>'+numbers.map(i=>'<p:sldId id="'+(255+i)+'" r:id="rId'+i+'"/>').join('')+'</p:sldIdLst><p:sldSz cx="'+emu(SLIDE_W)+'" cy="'+emu(SLIDE_H)+'"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>'},
    rels('ppt/_rels/presentation.xml.rels',[...numbers.map((i):[string,string]=>['slide','slides/slide'+i+'.xml']),['slideMaster','slideMasters/slideMaster1.xml'],['notesMaster','notesMasters/notesMaster1.xml'],['theme','theme/theme1.xml']]),
    {name:'ppt/theme/theme1.xml',text:theme(work.accent,language)},{name:'ppt/theme/theme2.xml',text:theme(work.accent,language)},
    {name:'ppt/slideMasters/slideMaster1.xml',text:'<p:sldMaster '+spaces+'><p:cSld><p:bg><p:bgPr>'+fill('#ffffff')+'<a:effectLst/></p:bgPr></p:bg>'+tree(holder('title',[emu(96),emu(86),emu(1088),emu(104)])+'<p:txBody><a:bodyPr/><a:lstStyle/><a:p>'+slideRuns(title,chars(language))+'</a:p></p:txBody></p:sp>')+'</p:cSld>'+colors+'<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3000" b="1"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2000"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>'},
    rels('ppt/slideMasters/_rels/slideMaster1.xml.rels',[['slideLayout','../slideLayouts/slideLayout1.xml'],['theme','../theme/theme1.xml']]),
    {name:'ppt/slideLayouts/slideLayout1.xml',text:'<p:sldLayout '+spaces+' type="titleOnly"><p:cSld name="'+xml(tr(locale,'제목만'))+'">'+tree(holder('title',[emu(96),emu(86),emu(1088),emu(104)])+'<p:txBody><a:bodyPr/><a:lstStyle/><a:p>'+slideRuns(title,chars(language))+'</a:p></p:txBody></p:sp>')+'</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'},
    rels('ppt/slideLayouts/_rels/slideLayout1.xml.rels',[['slideMaster','../slideMasters/slideMaster1.xml']]),
    {name:'ppt/notesMasters/notesMaster1.xml',text:'<p:notesMaster '+spaces+'><p:cSld><p:bg><p:bgPr>'+fill('#ffffff')+'<a:effectLst/></p:bgPr></p:bg>'+tree(holder('sldImg',[685800,1143000,5486400,3086100])+'</p:sp>'+holder('body',[685800,4400550,5486400,3600450],' idx="1"')+'<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="'+language.lang+'"/></a:p></p:txBody></p:sp>')+'</p:cSld>'+colors+'</p:notesMaster>'},
    rels('ppt/notesMasters/_rels/notesMaster1.xml.rels',[['theme','../theme/theme2.xml']]),
    ...slides.flatMap((art,k):OfficePart[]=>{
      const i=k+1,titled=art.parts.findIndex(p=>p.kind==='text'&&p.bold&&p.lines[0]===art.title);
      return [
        {name:'ppt/slides/slide'+i+'.xml',text:'<p:sld '+spaces+'><p:cSld><p:bg><p:bgPr>'+fill(art.back)+'<a:effectLst/></p:bgPr></p:bg>'+tree(art.parts.map((p,at)=>shape(p,at+2,at===titled,locale,language)).join(''))+'</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'},
        rels('ppt/slides/_rels/slide'+i+'.xml.rels',[['slideLayout','../slideLayouts/slideLayout1.xml'],['notesSlide','../notesSlides/notesSlide'+i+'.xml']]),
        {name:'ppt/notesSlides/notesSlide'+i+'.xml',text:'<p:notes '+spaces+'><p:cSld>'+tree(holder('sldImg',[685800,1143000,5486400,3086100])+'</p:sp>'+holder('body',[685800,4400550,5486400,3600450],' idx="1"')+'<p:txBody><a:bodyPr/><a:lstStyle/><a:p>'+slideRuns(art.note,chars(language))+'</a:p></p:txBody></p:sp>')+'</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>'},
        rels('ppt/notesSlides/_rels/notesSlide'+i+'.xml.rels',[['notesMaster','../notesMasters/notesMaster1.xml'],['slide','../slides/slide'+i+'.xml']]),
      ];
    }),
  ];
}
export const pptxOf=(work:SlidesWork,locale:AppLocale='ko')=>pack(pptxParts(work,locale),'application/vnd.openxmlformats-officedocument.presentationml.presentation');

// ---------------- files a step wrote as words ----------------
export function csvRows(text:string){
  const rows:string[][]=[[]];let cell='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=c;}
    else if(c==='"')quoted=true;else if(c===',')rows.at(-1)!.push(cell),cell='';
    else if(c==='\n'){rows.at(-1)!.push(cell.replace(/\r$/,''));cell='';rows.push([]);}else cell+=c;
  }
  if(cell||rows.at(-1)!.length)rows.at(-1)!.push(cell);else rows.pop();
  return rows;
}
/** Sheets are told apart by a line with their name. */
export function sheetsIn(text:string,name?:string,locale:AppLocale='ko'):BookSheet[]{
  const parts=text.replace(/^\ufeff/,'').split(/^##[ \t]*시트[ \t]*:[ \t]*(.+)$/m),out:BookSheet[]=[];
  if(parts[0].trim())out.push({name:name??tr(locale,'시트'),rows:csvRows(parts[0])});
  for(let i=1;i<parts.length;i+=2)out.push({name:parts[i].trim(),rows:csvRows(parts[i+1])});
  return out.map(s=>({...s,rows:s.rows.filter(r=>r.some(c=>c.trim()))})).filter(s=>s.rows.length);
}
export function slidesIn(title:string,text:string):SlidesWork{
  const slides=text.split(/^#{1,2}\s+(?=\S)/m).filter(p=>p.trim()).map(part=>{
    const [head,...rest]=part.split('\n'),lines=rest.map(l=>l.trim()).filter(Boolean),table=lines.filter(l=>/^\|.*\|$/.test(l)&&!/^[\s:|-]+$/.test(l)).map(l=>l.slice(1,-1).split('|').map(c=>c.trim()));
    return {title:head.trim(),big:'',columns:table[0]??[],rows:table.slice(1),note:lines.filter(l=>l.startsWith('>')).map(l=>l.replace(/^>[ \t]?/,'')).join('\n'),points:lines.filter(l=>!/^[>|]/.test(l)).map(l=>l.replace(/^(?:[-*•]|\d+[.)])\s+/,'').replace(/\*\*/g,'')).slice(0,8)};
  });
  return {kind:'slides',title,about:'',accent:'#2f6bff',slides,sources:[]};
}
const book=(sheets:BookSheet[],locale:AppLocale)=>pack(bookParts(sheets,locale),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
export const written=/\.(docx|xlsx|pptx|pdf)$/i;
/** What a step wrote, as the file its name promises. */
export async function realFile(path:string,text:string,pdf:(html:string)=>Promise<Blob>,locale:AppLocale='ko'):Promise<Blob>{
  const name=path.split('/').at(-1)!.replace(written,''),kind=written.exec(path)?.[1].toLowerCase();
  switch(kind){
    case 'docx':
    case 'pdf':{
      const heading=/^(?:[ \t]*\r?\n)* {0,3}#[ \t]+(\S[^\r\n]*)\r?(?:\n|$)/.exec(text);
      const title=heading?.[1].trim()??name,body=heading?text.slice(heading[0].length):text;
      return kind==='docx'?docxOf(title,body,locale):pdf(sheetOf('',title,body,'page','',locale).html);
    }
    case 'xlsx':return book(sheetsIn(text,name,locale),locale);
    case 'pptx':{
      const title=/^\s*#\s+(.+)$/m.exec(text)?.[1].trim()??name;
      return pptxOf(slidesIn(title,/^##\s/m.test(text)?text.replace(/^\s*#\s+.+\n?/,''):text),locale);
    }
    default:return new Blob([text],{type:'text/plain;charset=utf-8'});
  }
}

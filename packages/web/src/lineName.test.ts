import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clashText,lineChange} from './LineName.tsx';
import {appLocales} from '@aflow/core';
import lines from '../../core/src/locales/lines160.ts';
import {approvalWhenOptions,whenText} from './labels.ts';
import {getAppLocale,setAppLocale} from './i18n.ts';
import {fieldKey} from './titleConflicts.tsx';
import {commentPointTitle,type CommentPoint} from './commentTarget.ts';

test('선에 적은 것 가운데 바뀐 것만 저장하고, 그사이 남이 바꾼 칸은 먼저 알린다',()=>{
  const began={label:'처음',description:''};
  const lineSet=(...all:Parameters<typeof lineChange>)=>{const {set,clash}=lineChange(...all);return {set,clash};};
  assert.deepEqual(lineSet(began,began,began),{set:{},clash:[]});
  assert.deepEqual(lineSet(began,began,{label:'급한 건',description:''}),{set:{label:'급한 건'},clash:[]});
  assert.deepEqual(lineSet(began,began,{label:'',description:'하루 안에 답할 것'}),{set:{label:'',description:'하루 안에 답할 것'},clash:[]});
  // Somebody else changed the other field. Both stay.
  assert.deepEqual(lineSet(began,{...began,description:'남이 적음'},{label:'급한 건',description:''}),{set:{label:'급한 건'},clash:[]});
  assert.deepEqual(lineChange(began,{...began,label:'남이 적음'},{label:'급한 건',description:''}).clash,['label']);
  // Both wrote the same.
  assert.deepEqual(lineSet(began,{...began,label:'급한 건'},{label:'급한 건',description:''}),{set:{},clash:[]});
});

test('겹친 칸을 다시 저장해도 내가 적지 않은 칸은 남이 적은 대로 둔다',()=>{
  const began={label:'처음',description:'옛 뜻'},now={label:'남의 이름',description:'남의 뜻'};
  const first=lineChange(began,now,{label:'내 이름',description:'옛 뜻'});
  assert.deepEqual([first.clash,first.shown],[['label'],{label:'내 이름',description:'남의 뜻'}]);
  assert.deepEqual(lineChange(now,now,first.shown).set,{label:'내 이름'});
});

test('두 칸이 모두 겹치면 둘 다 알린다',()=>{
  const now={label:'남의 이름',description:''},{clash}=lineChange({label:'처음',description:'옛 뜻'},now,{label:'내 이름',description:'내 뜻'});
  assert.equal(clashText(clash,now),'그사이 다른 곳에서 바꿨습니다. 지금 이름은 ‘남의 이름’입니다. 지금 의미는 비어 있습니다. 내가 적은 것으로 바꾸려면 저장을 누르세요.');
});

test('손대지 않은 칸은 앞뒤 빈칸도 그대로 두고, 고친 칸은 빈칸을 뺀다',()=>{
  const began={label:'처음',description:' 뜻\n'};
  assert.deepEqual(lineChange(began,began,began).set,{});
  assert.deepEqual(lineChange(began,began,{label:'처음 ',description:' 뜻\n'}).set,{});
  assert.deepEqual(lineChange(began,began,{label:' 새 이름 ',description:' 새 뜻\n'}).set,{label:'새 이름',description:'새 뜻'});
});

test('승인에서 나가는 선의 조건은 우리말로 보인다',()=>{
  assert.deepEqual([whenText('approved','approval'),whenText('rejected','approval'),whenText('approved','decision'),whenText('좋음','decision')],['승인하면','거절하면','approved','좋음']);
});


test('새 번역은 여섯 언어를 갖추고 치환자를 보존한다',()=>{
  const slots=(message:string)=>(message.match(/\{\d+\}/g)??[]).sort();
  for(const [source,row] of Object.entries(lines)){
    assert.equal(row.length,appLocales.length-1,source);
    for(const text of row){
      assert.ok(text.trim(),source);
      assert.deepEqual(slots(text),slots(source),source);
    }
  }
});

test('언어를 전환해도 승인 조건과 사용자 원문은 그대로 쓴다',()=>{
  const initial=getAppLocale(),legacy='승인하면 {0} $&';
  try{
    for(const [i,locale] of appLocales.entries()){
      setAppLocale(locale);
      const approved=i===0?'승인하면':lines['승인하면'][i-1];
      const rejected=i===0?'거절하면':lines['거절하면'][i-1];
      assert.deepEqual(approvalWhenOptions().map(([value])=>value),['','approved','rejected']);
      assert.deepEqual(approvalWhenOptions('approved'),[['approved',approved],['rejected',rejected]]);
      assert.deepEqual(approvalWhenOptions(legacy),[['approved',approved],['rejected',rejected],[legacy,legacy]]);
      assert.equal(whenText('approved','decision'),'approved');
      assert.equal(whenText(legacy,'approval'),legacy);
      const emptyLine={target:{type:'edge',id:'edge'},kind:'선',title:''} as CommentPoint;
      const unnamed=i===0?'이름 없는 선':lines['이름 없는 선'][i-1];
      assert.equal(commentPointTitle(emptyLine),unnamed);
      assert.equal(commentPointTitle({...emptyLine,target:{type:'node',id:'module'}}),unnamed);
      assert.equal(commentPointTitle({...emptyLine,title:'이름 없는 선'}),'이름 없는 선');
    }
  } finally {setAppLocale(initial);}
});

test('선 편집 충돌을 언어 전환 뒤에도 같은 초안과 원문으로 표시한다',()=>{
  const initial=getAppLocale(),scope={flowId:'board',edgeId:'edge'};
  const raw='原文 {0} $&', base={label:'기존',description:''}, now={label:raw,description:'다른 뜻'};
  const draft={label:'自分の下書き',description:''};
  const {set,shown,clash}=lineChange(base,now,draft);
  assert.equal(fieldKey(scope,'선 이름'),fieldKey(scope,'선 라벨'));
  assert.notEqual(fieldKey(scope,'선 이름'),fieldKey(scope,'의미'));
  try{
    setAppLocale('fr');
    assert.equal(clashText(clash,now),[
      lines['그사이 다른 곳에서 바꿨습니다.'][5],
      lines['지금 이름은 ‘{0}’입니다.'][5].replace('{0}',()=>raw),
      lines['내가 적은 것으로 바꾸려면 저장을 누르세요.'][5],
    ].join(' '));
    assert.deepEqual(set,{label:'自分の下書き'});
    assert.deepEqual(shown,{label:'自分の下書き',description:'다른 뜻'});
  } finally {setAppLocale(initial);}
});

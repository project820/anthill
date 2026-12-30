import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {blocksOf,Said} from './Said.tsx';

test('답에 쓰인 제목, 목록, 표를 나누고 나머지 글은 그대로 둔다',()=>{
  const text='## 결론\n\n**경주**가 좋습니다.\n- 가까움\n2) 충전소\n| 곳 | 시간 |\n|---|:--:|\n| 경주 | 1시간 |\n---\n3 * 4 = 12';
  assert.deepEqual(blocksOf(text).map(b=>b.kind==='table'?b.rows:b.kind+':'+('text' in b?b.text:'')),['head:결론','text:**경주**가 좋습니다.','item:가까움','item:충전소',[['곳','시간'],['경주','1시간']],'text:3 * 4 = 12']);
});
test('태그는 글로 보여 주고, 웹 주소만 새 창 링크로 만든다',()=>{
  const html=renderToStaticMarkup(createElement(Said,{text:'<img src=x onerror=1> [출처](https://a.kr/b) javascript:alert(1)'}));
  assert.ok(!html.includes('<img'));
  assert.equal(html.match(/<a /g)?.length,1);
  assert.match(html,/href="https:\/\/a\.kr\/b" target="_blank" rel="noopener noreferrer"/);
});

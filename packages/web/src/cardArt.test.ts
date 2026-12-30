import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {CardDeck} from '@aflow/core';
import {cardMarkup,zipOf} from './cardArt.ts';

const deck=(kind:CardDeck['kind']):CardDeck=>({kind,ratio:'1:1',accent:'#ff8a3d',style:'',items:[{kicker:'소식',title:'<표지> & 제목',body:'본문',source:'',scene:''}]});
test('카드에는 글을 얹고, 그림은 만든 그대로 둔다',()=>{
  const card=cardMarkup(deck('cards').items[0],deck('cards'),0,'blob:x'),image=cardMarkup(deck('images').items[0],deck('images'),0,'blob:x');
  assert.match(card,/&lt;표지&gt; &amp; 제목/);
  assert.ok(image.includes('blob:x')&&!image.includes('제목')&&!image.includes('shade'));
});
test('여러 장을 한글 이름 그대로 한 파일에 담는다',async()=>{
  const bytes=new Uint8Array(await zipOf([{name:'01 겨울.png',bytes:new Uint8Array([1,2,3])},{name:'02 b.png',bytes:new Uint8Array([4])}]).arrayBuffer()),view=new DataView(bytes.buffer),end=bytes.length-22;
  assert.deepEqual([view.getUint32(end,true),view.getUint16(end+10,true),view.getUint32(view.getUint32(end+16,true),true)],[0x06054b50,2,0x02014b50]);
  assert.equal(view.getUint32(14,true),0x55bc801d);
  assert.ok(new TextDecoder().decode(bytes).includes('01 겨울.png'));
});

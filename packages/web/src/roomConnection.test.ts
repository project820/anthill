/// <reference types="node" />
import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

import type {Api} from './api.ts';

// Run the real connection effect after server rendering without mounting a browser.
// The React hooks for state, refs and callbacks come from the normal renderer.
const hooks=registerHooks({
  resolve(name,context,next){
    if(name==='react' && /\/(?:realtime|useRoom)\.ts/.test(context.parentURL??''))
      return {url:'test:room-effects',shortCircuit:true};
    return next(name,context);
  },
  load(url,context,next){
    if(url==='test:room-effects')return {format:'module',shortCircuit:true,source:`
      export * from "${import.meta.resolve('react')}";
      export function useEffect(effect){globalThis.roomEffects.push(effect);}
    `};
    return next(url,context);
  },
});
const {useRealtime}=await import('./realtime.ts').finally(()=>hooks.deregister());

for(const mode of ['normal','slow','revoked','desktop'] as const){
  test('board startup and HTTP fallback · '+mode,async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const effects:(()=>()=>void)[]=[];
    const calls:string[]=[];
    const cleanup:(()=>void)[]=[];
    t.after(()=>cleanup.forEach(fn=>fn()));
    const doc=sampleContactFlow();
    const sockets:Socket[]=[];
    class Socket {
      static OPEN=1;
      readyState=1;
      onmessage?:(event:{data:string})=>void;
      onclose?:(event:{code:number;reason:string})=>void;
      constructor(){sockets.push(this);}
      snapshot(){this.onmessage?.({data:JSON.stringify({type:'snapshot',doc,threads:[],session:'봄#1234'})});}
      send(){}
      close(){}
    }
    const install=(key:string,value:unknown)=>{
      const old=Object.getOwnPropertyDescriptor(globalThis,key);
      Object.defineProperty(globalThis,key,{configurable:true,value});
      t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else Reflect.deleteProperty(globalThis,key);});
    };
    install('roomEffects',effects);
    install('window',{setTimeout,clearTimeout,dispatchEvent(){}});
    install('location',{href:'http://127.0.0.1:1/'});
    install('WebSocket',Socket);
    const api={
      listRuns:async()=>({runs:[]}),
      getFlow:async()=>{calls.push('flow');return {doc,threads:[]};},
      room:async()=>{calls.push('room');return {enabled:true};},
      chat:async()=>{calls.push('chat');return {messages:[],more:false};},
    } as unknown as Api;
    function Probe(){useRealtime(doc.flow.id,api,mode==='desktop'?{actor:'나',desktop:true,token:''}:{actor:'봄',editor:true,token:'edit_fixture'});return null;}
    renderToStaticMarkup(createElement(Probe));
    for(const effect of effects)cleanup.push(effect());
    assert.equal(sockets.length,1);
    assert.deepEqual(calls,[]);
    const first=sockets[0];
    if(mode==='normal'||mode==='desktop')first.snapshot();
    if(mode==='revoked')first.onclose?.({code:1008,reason:'Access revoked'});
    t.mock.timers.tick(1000);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,mode==='normal'||mode==='desktop'?['room','chat']:mode==='slow'?['flow','room','chat']:[]);
    if(mode==='normal'||mode==='desktop'){
      first.onclose?.({code:1006,reason:''});
      t.mock.timers.tick(600);
      assert.equal(sockets.length,2);
      sockets[1].snapshot();
      await new Promise(resolve=>setImmediate(resolve));
      assert.deepEqual(calls,['room','chat','room','chat']);
    }
    if(mode==='revoked')assert.equal(sockets.length,1);
  });
}

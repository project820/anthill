/** @jsxRuntime automatic */
import {useId,useRef,useState} from 'react';
import type {Account as Person} from '@aflow/core';
import {useAnchoredPanel} from './popover.ts';
import {ui,useLanguage} from './i18n.ts';

export function AccountDetails({account,signOut}:{account:Person;signOut?:()=>void;}){
  useLanguage();
  return <section aria-label={ui('계정')} style={{overflowWrap:'anywhere'}}>
    <strong>{account.name}</strong>
    {account.email&&<p>{account.email}</p>}
    {signOut&&<button type="button" onClick={signOut}>{ui('로그아웃')}</button>}
  </section>;
}

export function Account({account,name,connection,signOut}:{account?:Person;name:string;connection?:string;signOut?:()=>void;}){
  useLanguage();
  const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false),[failed,setFailed]=useState<string>();
  useAnchoredPanel(open,trigger,panel,224);
  const title=account?.name||name||ui('나'),initial=Array.from(title)[0];
  if(!account)return <span className="person-avatar self" data-connection={connection} role="img" title={title} aria-label={title}>{initial}</span>;
  const picture=account.picture;
  return <>
    <button ref={trigger} className="person-avatar self" data-connection={connection} type="button"
      popoverTarget={id} aria-label={ui('{0} 계정',title)} aria-expanded={open} title={title}
      style={{padding:0,border:0,minWidth:0,minHeight:0}}>
      {picture&&picture!==failed?<img src={picture} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(picture)}
        style={{width:24,height:24,borderRadius:'50%',objectFit:'cover'}}/>:initial}
    </button>
    <div ref={panel} id={id} popover="auto" className="model-menu" onToggle={event=>setOpen(event.newState==='open')}>
      <AccountDetails account={account} signOut={signOut&&(()=>{panel.current?.hidePopover();signOut();})}/>
    </div>
  </>;
}

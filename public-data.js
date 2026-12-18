/* Public read-only data: instant rendering, single-flight refresh and bounded retries. */
window.MihbaraPublicData=(()=>{
'use strict';
const KEY='mihbara_public_snapshot_v1', LEGACY='school_data_v2';
let snapshot=null, signature='', pending=null, revision=0;
const valid=d=>d&&Array.isArray(d.notices)&&Array.isArray(d.queries);
function clean(d){
 if(!valid(d))throw Error('Invalid public data');
 const notices=d.notices.filter(n=>n&&window.MihbaraMeta.isVisible(n));
 const ids=new Set(notices.map(n=>String(n.id)));
 const queries=d.queries.filter(q=>q&&/^@post:\d+$/.test(String(q.student||''))&&ids.has(String(q.student).slice(6)));
 return {notices,queries};
}
function remember(data,at){
 const safe=clean(data),payload=JSON.stringify(safe);
 const changed=!snapshot||signature!==payload;
 if(changed){signature=payload;snapshot={data:safe,at};}
 else snapshot.at=at;
 try{if(changed)localStorage.setItem(KEY,JSON.stringify(snapshot));localStorage.setItem(KEY+':at',String(at));}catch{}
 return changed;
}
try{
 const saved=JSON.parse(localStorage.getItem(KEY)||'null');
 const legacy=saved?null:JSON.parse(localStorage.getItem(LEGACY)||'null');
 if(valid(saved?.data)){const t=Math.max(Number(saved.at)||0,Number(localStorage.getItem(KEY+':at'))||0);const data=clean(saved.data);snapshot={data,at:t};signature=JSON.stringify(data);}
 else if(valid(legacy))remember(legacy,0);
}catch{}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function attempt(timeout){
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),timeout);
 try{
  const url=new URL(window.MihbaraConfig.API_URL);url.searchParams.set('action','loadData');url.searchParams.set('t',String(Date.now()));
  const response=await fetch(url.href,{signal:ctl.signal,cache:'no-store'});
  if(!response.ok)throw Error('HTTP '+response.status);
  const result=await response.json();
  if(result.status!=='success'||!valid(result.data))throw Error('Invalid response');
  return result.data;
 }finally{clearTimeout(timer);}
}
function refresh(){
 if(pending)return pending;
 const started=revision;
 pending=(async()=>{
  if(navigator.onLine===false)return {ok:false,changed:false};
  for(const [i,timeout] of [18000,25000].entries()){
   try{
    if(i)await wait(1200);
    const data=await attempt(timeout);
    if(started!==revision)return {ok:false,changed:false};
    return {ok:true,changed:remember(data,Date.now())};
   }catch{if(navigator.onLine===false)break;}
  }
  return {ok:false,changed:false};
 })().finally(()=>{pending=null;});
 return pending;
}
function update(data){revision++;remember(data,snapshot?.at||0);}
return {read:()=>snapshot?.data||null,updatedAt:()=>snapshot?.at||0,refresh,update};
})();

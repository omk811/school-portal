/* Public read-only data: instant snapshot, hash delta sync, batched first load,
   attachments fetched on demand, anonymous aggregate stats. */
window.MihbaraPublicData=(()=>{
'use strict';
const KEY='mihbara_public_snapshot_v1', LEGACY='school_data_v2', BATCH=30;
let snapshot=null, signature='', pending=null, revision=0;
const listeners=new Set(), imageCache=new Map();
const valid=d=>d&&Array.isArray(d.notices)&&Array.isArray(d.queries);
function clean(d){
 if(!valid(d))throw Error('Invalid public data');
 const notices=d.notices.filter(n=>n&&window.MihbaraMeta.isVisible(n));
 const ids=new Set(notices.map(n=>String(n.id)));
 const queries=d.queries.filter(q=>q&&/^@post:\d+$/.test(String(q.student||''))&&ids.has(String(q.student).slice(6))&&String(q.status||'')!=='pending');
 return {notices,queries};
}
function notify(){listeners.forEach(fn=>{try{fn(snapshot?.data||null);}catch{}});}
function remember(data,at,hash){
 const safe=clean(data),payload=JSON.stringify(safe);
 const changed=!snapshot||signature!==payload;
 if(changed){signature=payload;snapshot={data:safe,at,hash:hash||snapshot?.hash||''};}
 else{snapshot.at=at;if(hash)snapshot.hash=hash;}
 try{if(changed)localStorage.setItem(KEY,JSON.stringify(snapshot));localStorage.setItem(KEY+':at',String(at));}catch{}
 if(changed)notify();
 return changed;
}
try{
 const saved=JSON.parse(localStorage.getItem(KEY)||'null');
 const legacy=saved?null:JSON.parse(localStorage.getItem(LEGACY)||'null');
 if(valid(saved?.data)){const t=Math.max(Number(saved.at)||0,Number(localStorage.getItem(KEY+':at'))||0);const data=clean(saved.data);snapshot={data,at:t,hash:saved.hash||''};signature=JSON.stringify(data);}
 else if(valid(legacy))remember(legacy,0,'');
}catch{}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function request(params,timeout){
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),timeout);
 try{
  const url=new URL(window.MihbaraConfig.API_URL);
  url.searchParams.set('action','loadData');url.searchParams.set('t',String(Date.now()));
  Object.entries(params||{}).forEach(([k,v])=>{if(v!==''&&v!=null)url.searchParams.set(k,String(v));});
  const response=await fetch(url.href,{signal:ctl.signal,cache:'no-store'});
  if(!response.ok)throw Error('HTTP '+response.status);
  const result=await response.json();
  if(result.status!=='success'||(!result.unchanged&&!valid(result.data)))throw Error('Invalid response');
  return result;
 }finally{clearTimeout(timer);}
}
function mergeBatch(base,batch){
 const notices=new Map((base?.notices||[]).map(n=>[String(n.id),n]));
 (batch.notices||[]).forEach(n=>notices.set(String(n.id),n));
 const queries=new Map((base?.queries||[]).map(q=>[String(q.id??q.student),q]));
 (batch.queries||[]).forEach(q=>queries.set(String(q.id??q.student),q));
 return {notices:[...notices.values()],queries:[...queries.values()]};
}
async function attempt(timeout,started){
 // مزامنة التغييرات فقط: بصمة النسخة المحلية تختصر الرد إلى «لا تغيير».
 if(snapshot?.hash){
  const result=await request({hash:snapshot.hash},timeout);
  if(started!==revision)return {ok:false,changed:false};
  if(result.unchanged){snapshot.at=Date.now();try{localStorage.setItem(KEY+':at',String(snapshot.at));}catch{}return {ok:true,changed:false};}
  return {ok:true,changed:remember(result.data,Date.now(),result.hash||'')};
 }
 if(snapshot){
  const result=await request({},timeout);
  if(started!==revision)return {ok:false,changed:false};
  return {ok:true,changed:remember(result.data,Date.now(),result.hash||'')};
 }
 // أول زيارة: دفعات متتابعة، تُعرض أول دفعة فور وصولها ثم تكتمل البقية.
 let merged=null,before=0,total=Infinity,hash='';
 while(merged===null||merged.notices.length<total){
  const result=await request({limit:BATCH,before:before||''},timeout);
  if(started!==revision)return {ok:false,changed:false};
  if(result.unchanged)break;
  hash=result.hash||hash;
  total=Number.isFinite(Number(result.total))?Number(result.total):result.data.notices.length;
  merged=mergeBatch(merged,result.data);
  remember(merged,Date.now(),merged.notices.length>=total?hash:'');
  if(result.data.notices.length<BATCH)break;
  before=Math.min(...result.data.notices.map(n=>Number(n.id)||Infinity));
  if(!Number.isFinite(before))break;
 }
 return {ok:true,changed:true};
}
function refresh(){
 if(pending)return pending;
 const started=revision;
 pending=(async()=>{
  if(navigator.onLine===false)return {ok:false,changed:false};
  for(const [i,timeout] of [18000,25000].entries()){
   try{
    if(i)await wait(1200);
    return await attempt(timeout,started);
   }catch{if(navigator.onLine===false)break;}
  }
  return {ok:false,changed:false};
 })().finally(()=>{pending=null;});
 return pending;
}
function update(data){revision++;remember(data,snapshot?.at||0,snapshot?.hash||'');}
async function fetchImage(id){
 const key=String(id);
 if(imageCache.has(key))return imageCache.get(key);
 try{
  const saved=sessionStorage.getItem('mihbara_img_'+key);
  if(saved){imageCache.set(key,saved);return saved;}
 }catch{}
 const url=new URL(window.MihbaraConfig.API_URL);
 url.searchParams.set('action','noticeImage');url.searchParams.set('id',key);
 const response=await fetch(url.href,{cache:'no-store'});
 if(!response.ok)throw Error('HTTP '+response.status);
 const result=await response.json();
 if(result.status!=='success')throw Error('Image unavailable');
 const img=String(result.img||'');
 imageCache.set(key,img);
 try{if(img)sessionStorage.setItem('mihbara_img_'+key,img);}catch{}
 return img;
}
function countStat(id,kind){
 try{
  fetch(window.MihbaraConfig.API_URL,{method:'POST',keepalive:true,
   body:new URLSearchParams({action:'countView',noticeId:String(id),kind:kind||'view'})}).catch(()=>{});
 }catch{}
}
return {read:()=>snapshot?.data||null,updatedAt:()=>snapshot?.at||0,refresh,update,
 onUpdate:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},fetchImage,countStat};
})();

'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../public-data.js'),'utf8');
const sample={notices:[{id:1,title:'exam',det:''}],queries:[]};
function setup({responses=[],saved=null,online=true}={}){
 let calls=0;const storage=new Map(saved?[['mihbara_public_snapshot_v1',JSON.stringify(saved)]]:[]);
 const navigator={onLine:online},window={MihbaraConfig:{API_URL:'https://example.test/'},MihbaraMeta:{isVisible:n=>!n.hidden}};
 const sandbox={window,navigator,URL,AbortController,Date,JSON,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},setTimeout:(fn,ms)=>ms===1200?setTimeout(fn,0):setTimeout(fn,ms),clearTimeout,fetch:async()=>{const r=responses[calls++];if(r instanceof Error)throw r;return {ok:true,json:async()=>r};}};
 vm.runInNewContext(source,sandbox);return {api:window.MihbaraPublicData,navigator,calls:()=>calls};
}
const success=data=>({status:'success',data});
test('snapshot is instant and simultaneous refreshes share a single request',async()=>{
 const {api,calls}=setup({saved:{data:sample,at:123},responses:[success(sample)]});
 assert.equal(api.read().notices[0].title,'exam');assert.equal(api.updatedAt(),123);
 const a=api.refresh(),b=api.refresh();assert.equal(a,b);
 assert.equal((await a).ok,true);assert.equal(calls(),1);assert.ok(api.updatedAt()>123);
});
test('temporary failure retries and retains last data until server responds',async()=>{
 const {api,calls}=setup({saved:{data:sample,at:123},responses:[new Error('slow'),success({notices:[],queries:[]})]});
 assert.equal(api.read().notices.length,1);assert.equal((await api.refresh()).ok,true);assert.equal(calls(),2);assert.equal(api.read().notices.length,0);
});
test('failed or offline reads do not clear data or advance the timestamp',async()=>{
 const {api,calls,navigator}=setup({saved:{data:sample,at:123},responses:[new Error('network'),new Error('network')]});
 assert.equal((await api.refresh()).ok,false);assert.equal(api.read().notices.length,1);assert.equal(api.updatedAt(),123);
 navigator.onLine=false;assert.equal((await api.refresh()).ok,false);assert.equal(calls(),2);
});
test('first visit failure is not mistaken for an empty dataset',async()=>{
 const {api}=setup({online:false});assert.equal((await api.refresh()).ok,false);assert.equal(api.read(),null);assert.equal(api.updatedAt(),0);
});
test('public storage excludes hidden notices and private queries',async()=>{
 const {api}=setup({responses:[success({notices:[{id:1},{id:2,hidden:true}],queries:[{student:'@post:1'},{student:'@post:2'},{student:'private'}]})]});
 await api.refresh();assert.equal(api.read().notices.length,1);assert.equal(api.read().queries.length,1);
});
test('a concurrent confirmed comment is not overwritten by an older read',async()=>{
 const {api}=setup({saved:{data:sample,at:123},responses:[success(sample)]});
 const p=api.refresh();api.update({...sample,queries:[{student:'@post:1',id:5}]});assert.equal((await p).ok,false);assert.equal(api.read().queries[0].id,5);
});

test('hash delta sync keeps snapshot when server reports unchanged',async()=>{
 const {api,calls}=setup({saved:{data:sample,at:123,hash:'h1'},responses:[{status:'success',unchanged:true,hash:'h1'}]});
 const result=await api.refresh();
 assert.equal(result.ok,true);assert.equal(result.changed,false);assert.equal(calls(),1);
 assert.equal(api.read().notices[0].title,'exam');assert.ok(api.updatedAt()>123);
});

test('first load fetches notices in batches and merges them',async()=>{
 const batch=(ids,total)=>({status:'success',hash:'full-hash',total,
   data:{notices:ids.map(id=>({id,title:'n'+id,det:''})),queries:[]}});
 const first=Array.from({length:30},(_,i)=>60-i);
 const second=Array.from({length:30},(_,i)=>30-i);
 const {api,calls}=setup({responses:[batch(first,60),batch(second,60)]});
 const result=await api.refresh();
 assert.equal(result.ok,true);assert.equal(calls(),2);
 assert.equal(api.read().notices.length,60);
});

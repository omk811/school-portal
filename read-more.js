/* المحبرة — اختصار آمن للنصوص الطويلة وإظهار الروابط كاملة */
window.MihbaraReadMore=(()=>{
'use strict';
const expanded=new Set();
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const linkPattern=()=>/\[([^\]\r\n]+)\]\(((?:https?:\/\/|www\.)[^\s<>"']+?)\)|(?:https?:\/\/|www\.)[^\s<>"'\u200b\u200e\u200f]+/gi;
function cleanURL(raw){
  let value=raw.replace(/[.,،؛;!؟:…]+$/u,'');
  for(const [left,right] of [['(',')'],['[',']'],['{','}']]){
    while(value.endsWith(right)&&value.split(right).length>value.split(left).length)value=value.slice(0,-1);
  }
  return value;
}
function tokens(value){
  const text=String(value??''),result=[];
  for(const match of text.matchAll(linkPattern())){
    const raw=match[2]||match[0],url=cleanURL(raw);
    let href=/^www\./i.test(url)?'https://'+url:url;
    try{
      const parsed=new URL(href);
      if(!['http:','https:'].includes(parsed.protocol)||!parsed.hostname||parsed.username||parsed.password)continue;
      result.push({start:match.index,end:match.index+match[0].length-(match[2]?0:raw.length-url.length),href,label:match[1]||url,host:parsed.hostname});
    }catch{}
  }
  return result;
}
function anchor(link,cls='ilink',label=link.label){
  return '<a href="'+escape(link.href)+'" class="'+escape(cls)+'" target="_blank" rel="noopener noreferrer">'+escape(label)+'</a>';
}
function linkify(value,cls='ilink'){
  const text=String(value??'');let html='',cursor=0;
  for(const link of tokens(text)){
    html+=escape(text.slice(cursor,link.start))+anchor(link,cls);cursor=link.end;
  }
  return html+escape(text.slice(cursor));
}
function preview(value){
  const text=String(value??'').trim(),chars=Array.from(text),lines=text.split(/\r?\n/);
  if(chars.length<=210&&lines.length<=4)return null;
  let short=Array.from(lines.slice(0,4).join('\n')).slice(0,210).join('');
  // لا نحول رابطًا مقطوعًا إلى رابط غير صالح.
  const crossing=tokens(text).find(link=>link.start<short.length&&link.end>short.length);
  if(crossing)short=short.slice(0,crossing.start);
  else if(short.length<text.length&&!/\s$/.test(short)){
    const cut=short.search(/\s+\S*$/);
    if(cut>short.length*.65)short=short.slice(0,cut);
  }
  return short.trimEnd()+'…';
}
function render(value,key,cls,format=linkify){
  const text=String(value??'').trim();if(!text)return '';
  const short=preview(text),full=format(text);
  if(short===null)return '<div class="'+escape(cls)+'">'+full+'</div>';
  const id='mhtext-'+String(key).replace(/[^a-zA-Z0-9_-]/g,'_'),open=expanded.has(id);
  const displayed=new Set(tokens(short).map(x=>x.href)),extra=[];
  for(const link of tokens(text)){
    if(displayed.has(link.href))continue;
    displayed.add(link.href);extra.push(link);
  }
  const links=extra.length?'<div class="mh-preview-links" aria-label="روابط المنشور">'+extra.map((link,i)=>anchor(link,'mh-preview-link',link.label===cleanURL(link.label)&&/^(https?:\/\/|www\.)/i.test(link.label)?'فتح الرابط '+(i+1)+' · '+link.host:link.label)).join('')+'</div>':'';
  return '<div class="mh-readmore" data-readmore-key="'+id+'"><div class="mh-text-preview"'+(open?' hidden':'')+'><div class="'+escape(cls)+'">'+format(short)+'</div>'+links+'</div><div class="'+escape(cls)+' mh-text-full" id="'+id+'"'+(open?'':' hidden')+'>'+full+'</div><button type="button" class="mh-readmore-btn" aria-controls="'+id+'" aria-expanded="'+open+'">'+(open?'عرض أقل ↑':'قراءة النص كاملًا ↓')+'</button></div>';
}
document.addEventListener('click',event=>{
  const b=event.target.closest('.mh-readmore-btn');if(!b)return;
  const wrap=b.closest('.mh-readmore'),full=wrap?.querySelector('.mh-text-full'),short=wrap?.querySelector('.mh-text-preview');
  if(!full||!short)return;
  const open=b.getAttribute('aria-expanded')!=='true',key=wrap.dataset.readmoreKey;
  full.hidden=!open;short.hidden=open;b.setAttribute('aria-expanded',String(open));b.textContent=open?'عرض أقل ↑':'قراءة النص كاملًا ↓';
  if(open)expanded.add(key);else{expanded.delete(key);if(b.getBoundingClientRect().top<0)b.scrollIntoView({block:'nearest',behavior:'instant'});}
});
return {render,preview,linkify};
})();
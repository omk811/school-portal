(() => {
'use strict';
const source=window.MihbaraPublicData;
const $=id=>document.getElementById(id),meta=window.MihbaraMeta;
const C={all:'جميع الشعب','5A':'خامس ١','5B':'خامس ٢','5C':'خامس ٣'};
let month=meta.toInput(Date.now()).slice(0,7),selected='',events=[],busy=false,loaded=false,upcoming=false,shown=null,retryTimer=0;
const todayKey=()=>meta.toInput(Date.now()).slice(0,10);
let requestedClass=new URLSearchParams(location.search).get('class');if(!['5A','5B','5C'].includes(requestedClass)){try{requestedClass=localStorage.getItem('mihbara_student_class_v1');}catch{}}if(['5A','5B','5C'].includes(requestedClass))$('calClass').value=requestedClass;
const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e};
function icsEscape(s){return String(s||'').replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n/g,'\\n')}
function downloadIcs(e){
  const reminder=Number(document.getElementById('calReminder')?.value||0);
  const stamp=new Date().toISOString().replace(/[-:]/g,'').split('.')[0]+'Z';
  let hash=0;for(const ch of e.title+e.due+e.cls)hash=(hash*31+ch.codePointAt(0))|0;
  let when;
  if(e.start){
    const startMs=Date.parse(e.due+'T'+e.start+':00+04:00');
    const endMs=e.end?Date.parse(e.due+'T'+e.end+':00+04:00'):startMs+3600000;
    const fmt=ms=>new Date(ms).toISOString().replace(/[-:]/g,'').split('.')[0]+'Z';
    when=['DTSTART:'+fmt(startMs),'DTEND:'+fmt(Math.max(endMs,startMs+900000))];
  }else{
    const [y,m,d]=e.due.split('-').map(Number);
    const end=new Date(Date.UTC(y,m-1,d+1)).toISOString().slice(0,10).replace(/-/g,'');
    when=['DTSTART;VALUE=DATE:'+e.due.replace(/-/g,''),'DTEND;VALUE=DATE:'+end];
  }
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Mihbara//Khalil Albalushi//AR','BEGIN:VEVENT',
    'UID:mihbara-'+e.due+'-'+e.cls+'-'+Math.abs(hash)+'@omk811.github.io','DTSTAMP:'+stamp,...when,
    'SUMMARY:'+icsEscape(e.title),
    'DESCRIPTION:'+icsEscape([meta.eventNames[e.event]||'موعد',C[e.cls]||e.cls,e.details].filter(Boolean).join('\n'))];
  if(reminder>0){
    const trigger=reminder>=1440?'-P'+Math.round(reminder/1440)+'D':'-PT'+reminder+'M';
    lines.push('BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+icsEscape(e.title),'TRIGGER:'+trigger,'END:VALARM');
  }
  lines.push('END:VEVENT','END:VCALENDAR');
  const url=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/calendar;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='مهمة-المحبرة-'+e.due+'.ics';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);
}
function shift(n){const [y,m]=month.split('-').map(Number);const d=new Date(Date.UTC(y,m-1+n,1));month=d.toISOString().slice(0,7);selected='';render();}
function visible(){const c=$('calClass').value,t=$('calType').value;return events.filter(e=>e.due.startsWith(month)&&(!upcoming||e.due>=todayKey())&&(c==='all'||e.cls==='all'||e.cls===c)&&(t==='all'||e.event===t))}
function render(){const [year,m]=month.split('-').map(Number),d=new Date(Date.UTC(year,m-1,1));$('calMonth').textContent=new Intl.DateTimeFormat(MihbaraDate.locale,{month:'long',year:'numeric',timeZone:'UTC'}).format(d);const list=visible(),grid=document.createDocumentFragment();['أحد','اثن','ثلا','أرب','خمي','جمع','سبت'].forEach(x=>grid.append(el('div','mh-cal-dayhead',x)));for(let i=0;i<d.getUTCDay();i++)grid.append(el('span','mh-cal-blank'));const days=new Date(Date.UTC(year,m,0)).getUTCDate(),today=meta.toInput(Date.now()).slice(0,10);
for(let day=1;day<=days;day++){const date=month+'-'+String(day).padStart(2,'0'),items=list.filter(x=>x.due===date),b=el('button','mh-cal-day',MihbaraDate.digits(day));b.type='button';b.setAttribute('aria-label',meta.dateLabel(date)+'، '+MihbaraDate.digits(items.length)+' موعد');b.setAttribute('aria-pressed',String(date===selected));if(date===today)b.classList.add('today');if(items.length)b.append(el('small','mh-cal-dot',MihbaraDate.digits(items.length)));b.onclick=()=>{selected=selected===date?'':date;render()};grid.append(b)}$('calGrid').replaceChildren(grid);$('calListTitle').textContent=selected?meta.dateLabel(selected):'مهام الشهر';$('calClear').hidden=!selected;
$('calSummary').textContent=loaded?MihbaraDate.digits(list.length)+' موعد في الشهر':'جاري تحميل المواعيد…';
const next=events.filter(e=>e.due>=todayKey()&&($('calClass').value==='all'||e.cls==='all'||e.cls===$('calClass').value)&&($('calType').value==='all'||e.event===$('calType').value)).sort((a,b)=>a.due.localeCompare(b.due))[0];const nextBox=$('mhNextTask');if(nextBox){nextBox.replaceChildren();if(next){nextBox.append(el('strong','',next.title),el('small','',meta.dateLabel(next.due)+' · '+(C[next.cls]||next.cls)))}else nextBox.textContent=loaded?'لا توجد مواعيد قادمة بهذا الاختيار.':'جاري تحميل المواعيد…';}const chosen=list.filter(e=>!selected||e.due===selected).sort((a,b)=>a.due.localeCompare(b.due));const frag=document.createDocumentFragment();if(!chosen.length&&loaded)frag.append(el('p','mh-cal-empty','لا توجد مهام بهذا الاختيار.'));for(const e of chosen){const item=el('article','mh-cal-event');const state=e.due<todayKey()?'past':e.due===todayKey()?'today':'upcoming';item.dataset.state=state;item.append(el('small','',state==='past'?'مضى الموعد':state==='today'?'اليوم':'قادم'));const title=el('strong','');title.innerHTML=MihbaraReadMore.linkify(e.title,'mh-cal-link');item.append(el('span','mh-cal-tag',meta.eventNames[e.event]||'موعد'),title,el('small','',meta.dateLabel(e.due)+(e.start?' · '+e.start+(e.end?'–'+e.end:''):'')+' · '+(C[e.cls]||e.cls)));if(e.details){const desc=el('div','mh-cal-description');desc.innerHTML=MihbaraReadMore.render(e.details,'calendar-'+e.due+'-'+e.cls+'-'+events.indexOf(e),'mh-cal-description',v=>MihbaraReadMore.linkify(v,'mh-cal-link'));item.append(desc)}
const safeImg=window.MihbaraConfig?.safeImageUrl(e.img);if(safeImg){const img=el('img','mh-cal-image');img.src=safeImg;img.referrerPolicy='no-referrer';img.alt='مرفق المهمة';img.loading='lazy';img.decoding='async';item.append(img)}
const addBtn=el('button','mh-cal-add','📅 أضف إلى تقويمي');addBtn.type='button';addBtn.onclick=()=>downloadIcs(e);item.append(addBtn);frag.append(item)}$('calEvents').replaceChildren(frag)}
function showData(d){if(!d)return;events=d.notices.filter(n=>meta.isVisible(n)).map(n=>({...meta.read(n),title:MihbaraDate.title(String(n.title||'').replace(/^\u200B/,'')),cls:String(n.cls||'all'),details:meta.strip(String(n.det||'')).replace(/\[\[MIHBARA_(?:FEATURED_BANNER|TICKER_ONLY|REACTIONS:[^\]]*)\]\]/g,'').trim(),img:String(n.img||'')})).filter(n=>n.due).map(n=>({...n,event:n.event||'other'}));loaded=true;shown=d;render();}
function status(){const at=source.updatedAt();$('calStatus').textContent=at?'آخر اتصال ناجح: '+MihbaraDate.header(new Date(at)):loaded?'جارٍ التحقق من أحدث المواعيد…':'بانتظار الاتصال · إعادة المحاولة تلقائيًا';}
async function load(){
 if(busy)return;busy=true;clearTimeout(retryTimer);$('calRefresh').disabled=true;
 try{const result=await source.refresh(),d=source.read();if(d&&(shown!==d||result.changed))showData(d);status();retryTimer=setTimeout(()=>{if(!document.hidden)load();},result.ok?60000:30000);}
 finally{busy=false;$('calRefresh').disabled=false;}
}
window.addEventListener('online',load);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-source.updatedAt()>60000)load();});
$('calToday').onclick=()=>{month=todayKey().slice(0,7);selected=todayKey();render()};$('calUpcoming').onclick=()=>{upcoming=!upcoming;selected='';$('calUpcoming').setAttribute('aria-pressed',String(upcoming));if(upcoming&&month<todayKey().slice(0,7))month=todayKey().slice(0,7);render()};$('calPrev').onclick=()=>shift(-1);$('calNext').onclick=()=>shift(1);$('calClear').onclick=()=>{selected='';render()};$('calClass').onchange=()=>{try{const v=$('calClass').value;if(v==='all')localStorage.removeItem('mihbara_student_class_v1');else localStorage.setItem('mihbara_student_class_v1',v);}catch{}render()};$('calType').onchange=render;$('calRefresh').onclick=load;try{const savedReminder=localStorage.getItem('mihbara_cal_reminder_v1');if(savedReminder!==null&&$('calReminder'))$('calReminder').value=savedReminder;}catch{}$('calReminder')?.addEventListener('change',()=>{try{localStorage.setItem('mihbara_cal_reminder_v1',$('calReminder').value);}catch{}});const cached=source.read();if(cached)showData(cached);else render();if(cached)status();load();
})();
import {balance,portfolio} from './ledger.js'
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const uid=()=>crypto.randomUUID()
export const $=selector=>document.querySelector(selector)
export const iso=d=>[d.getFullYear(),...([d.getMonth()+1,d.getDate()].map(x=>String(x).padStart(2,'0')))].join('-')
export const today=()=>iso(new Date())
export const date=s=>new Date(s+'T12:00:00')
export const shift=(s,days)=>{const d=date(s);d.setDate(d.getDate()+days);return iso(d)}
export function month(s,n=0,day=1){const d=date(s);return iso(new Date(d.getFullYear(),d.getMonth()+n,day))}
export const fmt=(s,o={month:'short',day:'numeric'})=>date(s).toLocaleDateString('en-US',o)
export const monthName=s=>fmt(s,{month:'long',year:'numeric'})
export const money=(n,currency='USD',digits=2)=>new Intl.NumberFormat('en-US',{style:'currency',currency,minimumFractionDigits:digits,maximumFractionDigits:digits}).format(n/100)
export const dollars=n=>n==null?'':(n/100).toFixed(2)
export const sum=(arr,fn=x=>x)=>arr.reduce((a,b)=>a+fn(b),0)
export const types=['Checking','Savings','Credit card','Cash','Brokerage','IRA','401k','HSA','Mortgage','Loan','Home','Vehicle','Asset','Liability']
export const groupFor=t=>['Banking','Banking','Credit cards','Banking','Investments','Investments','Investments','Investments','Loans','Loans','Property','Property','Property','Loans'][types.indexOf(t)]
export const invest=a=>groupFor(a.type)==='Investments'
export const account=(s,id)=>s.accounts.find(a=>a.id===id)
export const usd=(s,id,n)=>Math.round(n*(s.rates[account(s,id)?.currency]??1))
export const worth=(s,a,day=today())=>{
  let n=balance(s,a.id,day)
  if(invest(a)){const p=portfolio(s,a.id,day);n+=p.value+p.cashFlow}
  return n
}
export const net=(s,d=today())=>sum(s.accounts,a=>usd(s,a.id,worth(s,a,d)))
export const descending=(a,b)=>b.date.localeCompare(a.date)
export function lines(s,start='',end='9999',scope='All'){
  return s.transactions.filter(t=>!t.transferAccountId && t.date>=start && t.date<=end && (scope==='All'||(t.scope||account(s,t.accountId).scope||'Personal')===scope))
    .flatMap(t=>(t.splits?.length?t.splits:[t]).map(p=>({...t,category:p.category||'Uncategorized',amount:usd(s,t.accountId,p.amount)})))
}
export function grouped(rows,getKey){
  const result=new Map()
  for(const row of rows){const key=getKey(row);result.set(key,(result.get(key)||0)+row.amount)}
  return [...result].sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))
}
export const field=(label,name,value='',type='text',attrs='')=>`<label>${esc(label)}<input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`
export const select=(label,name,html)=>`<label>${esc(label)}<select name="${name}">${html}</select></label>`
export const option=(key,text,active)=>`<option value="${esc(key)}" ${key===active?'selected':''}>${esc(text)}</option>`
export const options=(arr,selected)=>arr.map(s=>option(s,s,selected)).join('')
export const check=(label,name,checked=false)=>`<label class="check"><input type="checkbox" name="${name}" ${checked?'checked':''}>${esc(label)}</label>`
const shapes={
 home:'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',plus:'M12 5v14M5 12h14',arrow:'M4 12h16m-6-6 6 6-6 6',up:'M5 16 16 5M6 5h10v10',down:'m6 9 6 6 6-6',next:'m9 6 6 6-6 6',left:'m15 6-6 6 6 6',close:'m6 6 12 12M6 18 18 6',
 search:'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 6 5 5',bell:'M18 8a6 6 0 0 0-12 0c0 6-3 7-3 9h18c0-2-3-3-3-9M10 21h4',
 bank:'M2 9 12 3l10 6H2Zm3 3v6m5-6v6m4-6v6m5-6v6M2 21h20',card:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM2 10h20M6 15h3',chart:'M3 4v16h18M6 15l5-6 4 3 6-8m-5 0h5v5',
 folder:'M3 6a2 2 0 0 1 2-2h5l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',lock:'M5 10H19V21H5ZM8 10V7a4 4 0 1 1 8 0v3m-4 5v2',
 pie:'M10 3a9 9 0 1 0 11 11H10ZM14 2v8h8a9 9 0 0 0-8-8Z',menu:'M3 6h18M3 12h18M3 18h18',undo:'M9 5 3 11l6 6M4 11h10q7 0 7 8',
 calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 11h18',
 gear:'M10 2h4l.7 2.6 2 .9L19 4.3l2.7 3-1.4 2.3.5 1.6 2 1v3l-2.6.8-.9 1.5.8 2.3-3.2 2-2-1.6H10l-2 1.6-3.2-2 .8-2.3-.9-1.5-2.5-.8v-3l2-1 .5-1.6-1.4-2.3 2.7-3 2.3 1.2 1.3-.9ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 cart:'M2 4h3l3 12h11l3-9H6M10 20a1 1 0 1 1-2 0 1 1 0 0 1 2 0M20 20a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
 bag:'M4 8h16l1 13H3ZM8 10V6a4 4 0 1 1 8 0v4',food:'M4 3v6q3 4 6 0V3M7 3v18M19 3q-6 3-5 11h5m0-11v18',
 car:'M3 17v-5l3-6h12l3 6v5H3Zm2 0v3m14-3v3M3 11h18M7 14h1m8 0h1',
 bolt:'M13 2 4 14h7l-1 8 10-13h-8Z',dollar:'M12 2v20m5-15c-2-3-10-2-10 2 0 5 10 1 10 6 0 4-8 5-11 1',
 repeat:'M3 8h17l-4-4M21 16H4l4 4',file:'M5 3h10l4 4v14H5ZM9 12h6m-6 4h6M14 3v5h5',
 upload:'M12 16V3M7 8l5-5 5 5M3 15v6h18v-6',check:'m4 12 5 5L20 6',edit:'m4 16 13-13 4 4-13 13-5 1Zm11-11 4 4',
 wifi:'M2 8q10-9 20 0M5 12q7-7 14 0m-11 4q4-4 8 0m-4 4v.1',list:'M4 5h.1M4 12h.1M4 19h.1M9 5h12M9 12h12M9 19h12',
 wallet:'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h15V8M21 12h-6v4h6Z',heart:'M12 21 3 12C-2 4 8 0 12 7c4-7 14-3 9 5Z'
}
export const icon=(name,size=18)=>`<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${shapes[name]||shapes.file}"/></svg>`
export const btn=(act,label,id='',cls='btn',glyph='')=>`<button type="button" class="${cls}" data-act="${act}" data-id="${esc(id)}">${glyph?icon(glyph,17):''}${esc(label)}</button>`
export const tool=(act,label,glyph,id='')=>`<button type="button" class="tool" data-act="${act}" data-id="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)}">${icon(glyph)}</button>`
export const table=(headers,rows)=>`<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')||`<tr><td colspan="${headers.length}" class="empty">No entries to show</td></tr>`}</tbody></table></div>`
export const tr=(...cells)=>`<tr>${cells.map(c=>`<td>${c}</td>`).join('')}</tr>`
export const tabs=(act,labels,current)=>`<div class="tabs">${labels.map(v=>btn(act,v,v,v===current?'active':'')).join('')}</div>`
export const amount=(n,c)=>`<span class="num ${n>0?'positive':''}">${n>0?'+':''}${money(n,c)}</span>`
export function notify(message){
  const el=$('#toast'); el.textContent=message;el.hidden=false;clearTimeout(notify.timer)
  notify.timer=setTimeout(()=>el.hidden=true,4200)
}
export function error(e){
  const message=(e.message||String(e)).replace(/^Error invoking remote method .*?: Error: /,'')
  const el=$('#modal[open] .error')
  if(el){el.textContent=message;el.scrollIntoView({block:'nearest'})}
  else notify(message)
}
export const close=()=>{$('#modal').close();$('#modal').replaceChildren()}
export function modal(title,body,submit,label='Save'){
  const el=$('#modal')
  el.innerHTML=`<form><header class="row between"><h2>${esc(title)}</h2>${tool('close','Close','close')}</header><div class="dialogbody">${body}<div class="error" role="alert"></div></div>${submit?`<footer class="row">${btn('close','Cancel')}<button class="btn primary" type="submit">${esc(label)}</button></footer>`:''}</form>`
  const form=el.querySelector('form')
  form.onsubmit=async event=>{
    event.preventDefault()
    if(!submit||form.busy)return
    form.busy=true
    try{await submit(Object.fromEntries(new FormData(form)),form)}catch(e){error(e)}finally{form.busy=false}
  }
  if(!el.open)el.showModal()
  el.querySelector('.dialogbody').scrollTop=0
  el.querySelector('input:not([type=checkbox]),select')?.focus({preventScroll:true})
}
export function download(name,data){
  const a=document.createElement('a');a.href=URL.createObjectURL(data instanceof Blob?data:new Blob([data]));a.download=name;a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}
export const csv=rows=>'\uFEFF'+rows.map(row=>row.map(v=>'"'+(typeof v==='string'&&/^\s*[=+\-@]/.test(v)?"'":'')+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n')
export function print(title,body){
  $('#paper').innerHTML=`<h1>${esc(title)}</h1>`+body
  if(window.finch)window.finch.print().catch(error)
  else window.print()
}

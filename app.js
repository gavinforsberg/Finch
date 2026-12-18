import * as ui from './ui.js'
import * as ledger from './ledger.js'
import {installFolderSync} from './folder-sync.js'
import {sample,empty} from './seed.js'
import {browserVault,sendCopy,receiveCopy} from './sync.js'
import {dashboard,investing} from './dashboard.js'
import {register,installRegister,applyRules} from './register.js'
import {installImports} from './import-ui.js'
import {reports,taxes} from './reports.js'
import {planner,editBill} from './planner.js'
import {extras} from './extras.js'
const {esc,account,option,btn,tool,icon,money,dollars,field,select,options,check,modal,close,$,notify,error,today,fmt,shift,worth,net,sum,usd,groupFor}=ui
const vault=window.finch||browserVault
const nav=['Home','Transactions','Bills & Income','Budgets','Investing','Reports']
const additional=['Planning','Taxes','Business','Records']
const titles={Records:'Emergency records',Business:'Business & rental',Home:'Overview'}
const logo=`<button class="logo" data-act="go" data-id="Home"><img src="./mark.svg" alt="">Finch</button>`

const history=[],folded=new Set()
let state,name,protectedFile=false,page='Home',view={},activeId='',saving=false
let actions=new Map()
function on(key,fn){actions.set(key,fn)}
async function action(key,id='',el,event){
  if(saving)return
  try{await actions.get(key)?.(id,el,event)}catch(e){error(e)}
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]')
  if(el)action(el.dataset.act,el.dataset.id||'',el,e)
  if(!e.target.closest('.more'))document.querySelectorAll('.more[open]').forEach(d=>d.open=false)
  if(!e.target.closest('aside,[data-act=menu]'))document.body.classList.remove('showmenu')
})
document.addEventListener('keydown',e=>{
  if(e.key==='Escape')document.body.classList.remove('showmenu')
  if(!state||$('#modal').open||e.target.closest('input,textarea,select'))return
  const mod=e.ctrlKey||e.metaKey
  const key=e.key.toLowerCase()
  if(mod&&key==='z'){e.preventDefault();action('undo')}
  if(key==='/'||mod&&key==='k'){e.preventDefault();action('search')}
  if(mod&&key==='n'){e.preventDefault();action('editTx')}
})
window.addEventListener('afterprint',()=>$('#paper').replaceChildren())
function go(next,id='',settings={}){
  close()
  if(!state)return
  page=next;activeId=id;view=settings
  document.body.classList.remove('showmenu')
  render()
  $('main').scrollTop=0
}
function validate(s){
  if(s?.version!==1||!['accounts','transactions','trades','bills','budgets','categories','rules','reports','goals'].every(k=>Array.isArray(s[k])))throw Error('Unsupported data file.')
  const ids=new Set(s.accounts.map(a=>a.id))
  if(ids.size!==s.accounts.length)throw Error('Duplicate account in file.')
  for(const a of s.accounts){
    if(!a.id||!Number.isSafeInteger(a.opening)||!Number.isFinite(s.rates[a.currency])||s.rates[a.currency]<=0)throw Error('Invalid account or currency in file.')
    money(0,a.currency)
  }
  for(const t of s.transactions)ledger.validateTransaction(s,t)
  for(const a of s.accounts.filter(ui.invest))ledger.portfolio(s,a.id)
  for(const item of [...s.trades,...s.bills])if(!ids.has(item.accountId))throw Error('Account missing from file.')
  return s
}
async function commit(label,fn){
  if(saving)throw Error('Please wait for the previous save.')
  saving=true
  const before=structuredClone(state)
  try{
    await fn()
    validate(state);await vault.save(state)
    history.push(before)
    if(history.length>12)history.shift()
    // Limit undo memory on files with many attached documents.
    if(state.transactions.some(t=>t.attachments?.length)){
      let bytes=0
      for(let i=history.length-1;i>=0;i--){
        bytes+=history[i].transactions.reduce((n,t)=>n+(t.attachments||[]).reduce((k,d)=>k+d.data.length,0),0)
        if(bytes>64000000&&i<history.length-1){history.splice(0,i+1);break}
      }
    }
  }catch(e){
    if(JSON.stringify(state)!==JSON.stringify(before)){
      state=before
      close();render()
    }
    throw e
  }finally{saving=false}
  close();render();notify(label)
}
function activate(file,doc,locked){
  state=validate(doc);name=file;protectedFile=locked;history.length=0;folded.clear()
  $('#paper').replaceChildren()
  document.title='Finch — '+name
  go('Home')
}
async function create(mode='new'){
  modal(mode==='receive'?'Receive encrypted copy':mode==='import'?'Open a Finch backup':'New data file',
    field('File name','name','','text','required maxlength="64" placeholder="Personal finances"')+
    (mode==='receive'?`<label>Encrypted transfer<input type="file" name="copy" accept=".finchsync" required></label>`:'')+
    field(mode==='new'?'Password':'File password','password','','password',mode==='new'?'autocomplete="new-password" minlength="8"':mode==='receive'?'required':'')+
    (mode==='new'?field('Confirm password','confirm','','password','autocomplete="new-password"')+
      `<small>Use at least eight characters. A lost password cannot be recovered.</small>${check('Allow an unencrypted file if no password is set','plain')}`:
      '<small>This opens a new local file. Existing data stays separate.</small>'),
    async f=>{
      const filename=f.name.trim(),pw=f.password
      if(mode==='new'&&pw!==f.confirm)throw Error('Passwords must match.')
      if(mode==='new'&&!pw&&!f.plain)throw Error('Choose a password or explicitly allow an unencrypted file.')
      const contents=mode==='receive'?validate(await receiveCopy(f.copy,pw)):empty()
      const doc=mode==='import'?await vault.importFile(filename,pw):await vault.create(filename,pw,contents)
      if(doc)activate(filename,doc,!!pw)
    },mode==='new'?'Create file':'Open copy')
}
async function files(){
  const list=await vault.list()
  modal('Data files',
    `<div class="row wrap">${btn('newFile','New file','','btn primary','plus')+btn('newFile','Receive copy','receive')+(window.finch?btn('newFile','Import backup','import'):'')}</div>
     <div class="choices">${list.map(file=>`<button data-act="open" data-id="${esc(file.name)}">${icon(file.locked?'lock':'folder')}<span>${esc(file.name)}</span><small>${file.name===name?'Current file':file.locked?'Encrypted':'Unencrypted'}</small>${icon('next')}</button>`).join('')}</div>
     ${state?`<div class="row wrap">${btn('backups','Backups','','btn')+(window.finch?btn('sync','Sync folder'):'')+btn('send','Send encrypted copy')+btn('lock','Close file','','btn','lock')}</div>`:''}
     <small>${window.finch?'Files are stored locally on this computer.':'Files are stored in this browser. Export a copy before clearing site data.'} Sample data is fictional. Start a new file for your own records.</small>`)
}
async function openFile(filename){
  const file=(await vault.list()).find(f=>f.name===filename)
  if(!file)throw Error('File no longer available.')
  const unlock=async pw=>activate(file.name,await vault.open(file.name,pw),file.locked)
  if(!file.locked)return unlock('')
  modal('Unlock '+file.name,field('Password','password','','password','required'),f=>unlock(f.password),'Unlock')
}
async function backups(){
  const list=await vault.backups()
  modal('Backups · '+name,`<p>Finch saves a previous version with each change. Times are UTC. Restoring a version also backs up your current file.</p>
    <div class="row wrap">${btn('backup','Back up now','','btn primary')+(window.finch?btn('export','Export file')+btn('folder','Show data folder'):'')}</div>
    <div class="choices">${list.map(f=>`<button data-act="restore" data-id="${esc(f)}">${icon('folder')}<span>${esc(f.replace(/T(\d\d)-(\d\d)-/,' $1:$2:').replace(/\.\d+Z\.finch$/,''))}</span><strong>Restore</strong></button>`).join('')||'<p class="muted">No backups yet</p>'}</div>`)
}
function alerts(){
  const out=[]
  if(state.alerts.low>0)for(const a of state.accounts.filter(a=>!a.closed&&groupFor(a.type)==='Banking')){
    const value=worth(state,a)
    if(usd(state,a.id,value)<state.alerts.low)out.push([a.name+' is below your threshold',money(value,a.currency)])
  }
  if(state.alerts.large>0)for(const t of state.transactions.filter(t=>!t.transferId&&t.date>=shift(today(),-7)&&t.date<=today()&&Math.abs(usd(state,t.accountId,t.amount))>=state.alerts.large))out.push([t.payee+' · '+fmt(t.date),money(t.amount,account(state,t.accountId).currency)])
  for(const b of state.bills.filter(t=>t.date<=shift(today(),3)))out.push([b.payee+' due '+fmt(b.date),money(b.amount,account(state,b.accountId).currency)])
  return out
}
function baseActions(){
  actions=new Map()
  on('close',close);on('go',goTo);on('files',files);on('open',openFile);on('newFile',mode=>create(mode||'new'))
  function goTo(id){go(id)}
  on('lock',async()=>{
    await vault.lock();history.length=0;state=name=null;view={};protectedFile=false
    $('#paper').replaceChildren();$('#toast').hidden=true;document.title='Finch'
    close();render()
  })
  on('send',()=>modal('Send encrypted copy',`<p>Download a snapshot, then use Receive copy on another device. Changes made on the two devices stay separate. Bank credentials are excluded.</p>${field('Transfer password','password','','password','required minlength="8"')+field('Confirm password','again','','password','required')}`,async f=>{
    if(f.password!==f.again)throw Error('Passwords must match.')
    await sendCopy(state,f.password);close()
  },'Download'))
  on('backup',async()=>{await vault.backup();await backups()})
  on('backups',backups);on('folder',()=>vault.showFolder())
  on('export',async()=>{if(await vault.exportFile()){close();notify('Backup exported')}})
  on('restore',id=>modal('Restore backup?',`<p>Replace current entries with the version from ${esc(id)}?</p>`,async()=>activate(name,await vault.restore(id),protectedFile),'Restore'))
  on('undo',async()=>{
    if(!history.length)return notify('No changes to undo')
    saving=true
    try{await vault.save(history.at(-1));state=history.pop();render();notify('Last change undone')}finally{saving=false}
  })
  on('search',()=>{go('Transactions');$('#query')?.focus()})
  on('menu',()=>document.body.classList.toggle('showmenu'))
  on('fold',id=>{if(folded.has(id))folded.delete(id);else folded.add(id);render()})
  on('settings',()=>modal('Tools & settings',`<div class="choices">${[
    ['files','Data files','folder'],['manageAccounts','Manage accounts','bank'],['categories','Categories','list'],['rules','Payee rules','repeat'],['alerts','Alerts','bell'],['backups','Backup & restore','folder'],['send','Transfer to another device','arrow'],...(window.finch?[['sync','Sync with a shared folder','repeat'],['bank','SimpleFIN Bridge','bank'],['rates','Update exchange rates','repeat']]:[]),['lock','Close file','lock']
  ].map(([act,label,img])=>btn(act,label,'','',img)).join('')}</div>`))
  on('rates',async()=>{
    const rates=await window.finch.fetchRates()
    await commit('Exchange rates updated',()=>Object.assign(state.rates,rates))
  })
  on('alerts',()=>modal('Alerts',`<div class="choices">${alerts().map(([text,n])=>`<div><span>${esc(text)}</span><strong>${esc(n)}</strong></div>`).join('')||'<p>All caught up</p>'}</div>
  <h3>Alert thresholds in USD</h3><div class="grid2">${field('Low bank balance','low',dollars(state.alerts.low))+field('Large transaction','large',dollars(state.alerts.large))}</div>
  <small>Zero disables a threshold. Large transactions cover the past week. Upcoming bills and income appear three days before they’re due.</small>`,f=>commit('Alerts updated',()=>{state.alerts={low:ledger.cents(f.low),large:ledger.cents(f.large)}})))
}
function side(){
  const groups=new Map()
  for(const a of state.accounts.filter(a=>!a.closed&&!a.hidden)){
    if(!groups.has(a.group))groups.set(a.group,[])
    groups.get(a.group).push(a)
  }
  return `<aside>
    <button class="workspace" data-act="files">${icon(protectedFile?'lock':'folder',17)}<span>${esc(name)}</span>${icon('down',16)}</button>
    <div class="accountsHead row between"><h2>Accounts</h2>${tool('editAccount','Add account','plus')}</div>
    <div class="accounts">${[...groups].map(([key,list])=>`<section class="group">
      <button class="groupname ${folded.has(key)?'folded':''}" data-act="fold" data-id="${esc(key)}">${icon('down',14)}<span>${esc(key)}</span><b>${money(sum(list,a=>usd(state,a.id,worth(state,a))))}</b></button>
      ${folded.has(key)?'':list.map(a=>`<button data-act="goAccount" data-id="${esc(a.id)}" class="account ${activeId===a.id?'active':''}"><span title="${esc(a.name)}">${esc(a.name)}</span><span>${money(worth(state,a),a.currency)}</span></button>`).join('')}</section>`).join('')}
      ${btn('manageAccounts','Manage accounts','','link manage','gear')}
    </div>
    <div class="sidebottom"><div class="row between"><strong>Net worth</strong><b>${money(net(state))}</b></div>
    <div class="row">${icon('check',14)} Saved locally</div></div>
  </aside>`
}
function render(){
  baseActions()
  if(!state){
    $('#app').innerHTML=`<div class="welcome panel">${logo}<h1>Open your finances</h1><div class="row wrap">${btn('files','Open file','','btn primary','folder')+btn('newFile','New file','','btn','plus')}</div><p class="muted">Choose an existing data file, import a copy or start fresh.</p></div>`
    return
  }
  const accountOptions=selected=>state.accounts.filter(a=>a.id===selected||!a.closed).map(a=>option(a.id,a.name,selected)).join('')
  const ctx={...ui,ledger,state,view,activeId,on,action,go,commit,render,accountOptions,applyRules:t=>applyRules(state,t)}
  installRegister(ctx);installImports(ctx);if(window.finch)installFolderSync(ctx);on('editBill',id=>editBill(ctx,id))
  const content=page==='Home'?dashboard(ctx):page==='Transactions'?register(ctx):page==='Investing'?investing(ctx):page==='Reports'?reports(ctx):page==='Taxes'?taxes(ctx):['Bills & Income','Budgets'].includes(page)?planner(page,ctx):extras(page,ctx)
  const title=account(state,activeId)?.name||titles[page]||page
  const scroll=$('main')?.scrollTop||0,sideScroll=$('.accounts')?.scrollTop||0
  $('#app').innerHTML=`<header class="top">
    ${tool('menu','Accounts menu','menu')+logo}
    <nav>${nav.map(t=>btn('go',t,t,page===t?'active':'')).join('')}
      <details class="more"><summary class="${additional.includes(page)?'active':''}">More ${icon('down',14)}</summary><div class="panel">${(innerWidth<=420?['Budgets',...additional]:additional).map(t=>btn('go',titles[t]||t,t,'')).join('')}${btn('categories','Categories','','')+btn('rules','Payee rules','','')+(window.finch?btn('bank','Bank connection','',''):'')}</div></details>
    </nav>
    <div class="utilities row">${tool('search','Search transactions (/)','search')}<div class="${alerts().length?'hasAlerts':''}">${tool('alerts','Alerts','bell')}</div>${tool('settings','Tools and settings','gear')}</div>
  </header>
  <div class="shell">${side()}<main><div class="content">
    <div class="heading row between"><div><h1>${esc(title)}</h1>${page==='Home'?`<span class="today">${fmt(today(),{weekday:'long',month:'long',day:'numeric',year:'numeric'})}</span>`:''}</div>
    <div class="row">${history.length?tool('undo','Undo last change','undo'):''}
      ${page==='Home'?btn('import','Import','','btn','upload'):''}
      ${['Transactions','Home'].includes(page)?btn('editTx','Add transaction','','btn primary','plus'):''}
      ${page==='Home'&&state.sample?btn('newFile','Start a new file','','link newfile'):''}
    </div></div>
    ${page==='Home'&&state.sample?'<div class="mobile-sample row between"><span>Sample file</span>'+btn('newFile','Start a new file','','link')+'</div>':''}
    ${content}
  </div></main></div>`
  $('main').scrollTop=scroll;$('.accounts').scrollTop=sideScroll
  const selectMonth=$('[data-act=spendPeriod]')
  if(selectMonth)action('spendPeriod','',selectMonth)
}
async function start(){
  render()
  const list=await vault.list()
  if(!list.length)activate('Sample file',await vault.create('Sample file','',sample()),false)
  else if(list.length===1&&!list[0].locked)await openFile(list[0].name)
  else await files()
}
if(!window.finch&&'serviceWorker' in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(error)
start().catch(error)

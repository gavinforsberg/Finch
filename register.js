import {cents,balance,reconciled,upsertTransaction,removeTransaction} from './ledger.js'
import {loanSchedule} from './extras.js'
import {uid,esc,btn,tool,field,select,option,options,check,table,tr,amount,money,dollars,today,fmt,month,descending,account,modal,close,$,sum,groupFor,types,worth,invest,download,csv,notify,icon} from './ui.js'

const scopes=['Personal','Business','Rental']
const statusOptions=v=>[['','Uncleared'],['C','Cleared'],['R','Reconciled']].map(([k,t])=>option(k,t,v)).join('')
const data=(id,list)=>`<datalist id="${id}">${options([...new Set(list.filter(Boolean))])}</datalist>`
const tagList=str=>str.split(',').map(s=>s.trim()).filter(Boolean)
const currencyList=['USD','CAD','GBP','EUR','AUD','CHF','JPY','NZD','INR','MXN','BRL','CNY','DKK','HKD','KRW','NOK','PLN','SEK','SGD','ZAR']

export function applyRules(s,t){
  const rule=s.rules.find(r=>t.payee?.toLowerCase().includes(r.match.toLowerCase()))
  return rule?{...t,payee:rule.rename||t.payee,category:rule.category||t.category}:t
}
export function installRegister(ctx){
  const {state:s,on,render,commit,go,activeId,accountOptions}=ctx
  const active=s.accounts.filter(a=>!a.closed)
  const categories=()=>data('cats',s.categories.slice().sort())
  on('editAccount',id=>{
    const existing=account(s,id),a=existing||{type:types.includes(id)?id:'Checking',currency:'USD'}
    const hasTrades=s.trades.some(t=>t.accountId===a.id)
    const locked=existing&&(hasTrades||s.transactions.some(t=>t.accountId===id))
    const loanFields=()=>{$('#loanFields').hidden=!['Mortgage','Loan'].includes($('#modal [name=type]').value)}
    modal(existing?'Edit account':'Add account',
      field('Account name','name',a.name,'text','required maxlength="60"')+
      `<div class="grid2">${select('Account type','type',options(types,a.type))}${select('Currency','currency',options(currencyList,a.currency))}
        ${field('Opening balance','opening',dollars(a.opening??0),'text','required')+field('Group','group',a.group||groupFor(a.type),'text','list="groups" required')}
        ${select('Use for','scope',options(scopes,a.scope))+field('USD per currency unit','rate',s.rates[a.currency]??'','number','min="0.00000001" step="any" required')}</div>
        <small>Use a negative balance for money owed. Foreign balances are converted using the rate above.</small>
        <div id="loanFields" class="grid2">${field('APR (%)','apr',a.apr??5,'number','step="any" min="0"')+field('Term in months','months',a.months||360,'number','min="1" max="1200"')}</div>
        ${data('groups',s.accounts.map(b=>b.group).concat(types.map(groupFor)))}
        ${existing?`<div class="row">${check('Hide from sidebar','hidden',a.hidden)+check('Account closed','closed',a.closed)}</div>`:''}
        ${window.finch?btn('ratePreview','Look up exchange rate with Frankfurter','','link'):''}`,
      f=>commit(existing?'Account updated':'Account added',()=>{
        const name=f.name.trim(),rate=Number(f.rate)
        if(!name||!f.group.trim()||!rate)throw Error('Fill in the account, group and exchange rate.')
        if(s.accounts.some(b=>b!==existing&&b.name.toLowerCase()===name.toLowerCase()))throw Error('This name is already in use.')
        if(locked&&f.currency!==a.currency)throw Error('Cannot change currency after recording activity.')
        if(hasTrades&&!invest({type:f.type}))throw Error('This account holds securities.')
        s.rates[f.currency]=f.currency==='USD'?1:rate
        const record={...a,id:a.id||uid(),name,type:f.type,group:f.group.trim(),scope:f.scope,opening:cents(f.opening),currency:f.currency,hidden:!!f.hidden,closed:!!f.closed,months:+f.months,apr:+f.apr}
        if(['Mortgage','Loan'].includes(f.type)&&(!record.months||record.opening>=0))throw Error('Use a negative principal and a valid term for the loan schedule.')
        if(existing)Object.assign(a,record)
        else s.accounts.push(record)
      }))
    const form=$('#modal form').elements
    form.type.onchange=()=>{form.group.value=groupFor(form.type.value);loanFields()}
    form.currency.onchange=()=>{form.rate.value=s.rates[form.currency.value]??'';form.rate.readOnly=form.currency.value==='USD'}
    form.currency.onchange();loanFields()
  })
  on('ratePreview',async()=>{
    const el=$('#modal form').elements
    const rates=await window.finch.fetchRates()
    if(el.currency.value==='USD')return
    if(!rates[el.currency.value])throw Error('Rate unavailable. Enter it manually.')
    el.rate.value=rates[el.currency.value].toFixed(8)
  })
  on('manageAccounts',()=>modal('Manage accounts',`<div class="row between">${btn('editAccount','Add account','','btn primary','plus')}${btn('categories','Categories','','btn')}</div>`+
    table(['Account','Group','Status',''],s.accounts.map(a=>tr(btn('goAccount',a.name,a.id,'link'),esc(a.group),a.closed?'Closed':a.hidden?'Hidden':'Open',btn('editAccount','Edit',a.id,'btn small'))))))
  on('goAccount',id=>go('Transactions',id))
  on('scheduleLoan',id=>loanSchedule(ctx,account(s,id)))
  on('categories',()=>modal('Categories',`<div class="row">${btn('editCat','New category','','btn primary','plus')+btn('rules','Payee rules')}</div><small>Use a colon to group subcategories, for example Utilities:Internet.</small>`+table(['Name','Entries',''],s.categories.slice().sort().map(c=>tr(esc(c),s.transactions.filter(t=>t.category===c||t.splits?.some(p=>p.category===c)).length,btn('editCat','Edit',c,'link'))))))
  on('editCat',name=>modal(name?'Rename category':'New category',field('Category or Parent:Child','name',name,'text','required maxlength="80"'),f=>commit('Category saved',()=>{
    const next=f.name.trim()
    if(!next||s.categories.includes(next))throw Error('Choose a new category name.')
    if(!name)s.categories.push(next)
    else{
      s.categories[s.categories.indexOf(name)]=next
      for(const r of [...s.transactions,...s.budgets,...s.bills,...s.rules]){
        if(r.category===name)r.category=next
        for(const p of r.splits||r.paycheck?.splits||[])if(p.category===name)p.category=next
      }
      if(Object.hasOwn(s.taxMap,name)){s.taxMap[next]=s.taxMap[name];delete s.taxMap[name]}
    }
  })))
  on('rules',()=>modal('Payee rules',`<p>Apply the first matching rule to new entries and imports. Previous payees are remembered for autofill.</p>${btn('editRule','New rule','','btn primary','plus')}`+
    table(['Payee contains','Rename to','Category',''],s.rules.map(r=>tr(esc(r.match),esc(r.rename),esc(r.category),btn('editRule','Edit',r.id,'link'))))))
  on('editRule',id=>{
    const r=s.rules.find(r=>r.id===id)||{}
    modal('Payee rule',field('Payee contains','match',r.match,'text','required')+field('Rename to','rename',r.rename)+field('Category','category',r.category,'text','list="cats"')+categories()+(id?btn('deleteRule','Delete rule',id,'link negative'):''),
      f=>commit('Rule saved',()=>{
        if(!f.match.trim()||!f.rename.trim()&&!f.category.trim())throw Error('Enter a payee match and at least one change.')
        Object.assign(r,{...f,match:f.match.trim(),id:id||uid()});if(!id)s.rules.push(r)
        if(f.category&&!s.categories.includes(f.category))s.categories.push(f.category)
      }))
  })
  on('deleteRule',id=>commit('Rule deleted',()=>{s.rules=s.rules.filter(r=>r.id!==id)}))
  on('deleteTx',id=>modal('Delete transaction?',`<p>This will also remove the other side of a linked transfer.</p>`,()=>commit('Transaction deleted',()=>removeTransaction(s,id)),'Delete'))
  on('editTx',id=>{
    const t=s.transactions.find(t=>t.id===id)||{}
    if(!active.length&&!id)return ctx.action('editAccount')
    const accountId=t.accountId||active.find(a=>a.id===activeId)?.id||active[0]?.id
    const type=t.transferAccountId?'Transfer':t.amount>0?'Deposit':'Payment'
    const payees=s.transactions.slice().sort(descending)
    let attachments=t.attachments?.slice()||[]
    const part=(p={})=>`<div class="splitline">${field('Category','partCategory',p.category,'text','list="cats"')+field('Amount','partAmount',dollars(p.amount==null?null:p.amount*(type==='Payment'?-1:1)))+field('Memo','partMemo',p.memo)+tool('dropSplit','Remove split','close')}</div>`
    modal(id?'Edit transaction':'Add transaction',
      `<div class="grid2">${select('Account','accountId',accountOptions(accountId))+field('Date','date',t.date||today(),'date','required')}
      ${select('Type','type',options(['Payment','Deposit','Transfer'],type))+field('Amount','amount',dollars(t.amount==null?null:Math.abs(t.amount)),'text','placeholder="0.00" required inputmode="decimal"')}
      </div>
      ${field('Payee','payee',t.payee,'text','list="payees" autocomplete="off"')+data('payees',payees.map(p=>p.payee))}
      <div id="ordinary"><div class="row end">${field('Category','category',t.category,'text','list="cats" placeholder="Select or type a category"')+btn('split','Split','','btn','list')}</div>
      <div id="parts">${(t.splits||[]).map(part).join('')}</div><div id="remainder" class="muted"></div></div>
      <div id="transfer" class="grid2">${select('Other account','other',accountOptions(t.transferAccountId||active.find(a=>a.id!==accountId)?.id))+select('Direction','direction',options(['Send','Receive'],t.amount>0?'Receive':'Send'))+field('Amount in other currency','opposite',t.transferAmount?dollars(Math.abs(t.transferAmount)):'')}</div>
      ${categories()}<div class="grid2">${field('Memo','memo',t.memo)+field('Tags (comma separated)','tags',(t.tags||[]).join(', '))+field('Check #','check',t.check)+select('Status','status',statusOptions(t.status))}
      ${select('Use for','scope',options(scopes,t.scope||account(s,accountId)?.scope))}
      <label>Receipts or documents<input type="file" name="receipts" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"></label></div>
      <div id="documents"></div>${id?btn('deleteTx','Delete transaction',id,'link negative'):''}`,
      async(f,form)=>{
        const transfer=f.type==='Transfer',sign=f.type==='Payment'||transfer&&f.direction==='Send'?-1:1
        const n=cents(f.amount)
        if(n<=0)throw Error('Enter a positive amount and choose a direction.')
        const splits=transfer?[]:[...form.querySelectorAll('.splitline')].map(el=>({category:el.querySelector('[name=partCategory]').value.trim(),amount:sign*cents(el.querySelector('[name=partAmount]').value),memo:el.querySelector('[name=partMemo]').value}))
        const docs=attachments.slice()
        for(const file of form.elements.receipts.files){
          if(file.size>8*1024*1024||!/\.(pdf|png|jpe?g|webp|txt)$/i.test(file.name))throw Error('Choose PDF, PNG, JPEG, WebP or text files up to 8 MB each.')
          const data=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result.split(',')[1]);r.onerror=()=>rej(Error('Could not read receipt.'));r.readAsDataURL(file)})
          docs.push({name:file.name,data})
        }
        let tx={id:id||uid(),accountId:f.accountId,date:f.date,amount:sign*n,payee:f.payee.trim(),category:splits.length?'Split':f.category.trim()||'Uncategorized',memo:f.memo,check:f.check,tags:tagList(f.tags),status:f.status,splits,attachments:docs,scope:f.scope,bankId:t.bankId}
        if(transfer){
          tx.transferAccountId=f.other
          if(!tx.payee)tx.payee='Transfer'
          if(account(s,f.other)?.currency!==account(s,f.accountId).currency)tx.transferAmount=-sign*cents(f.opposite)
        }else if(!id&&!splits.length)tx=applyRules(s,tx)
        await commit('Transaction saved',()=>{
          upsertTransaction(s,tx)
          for(const cat of splits.length?splits.map(p=>p.category):[tx.category])if(!transfer&&!s.categories.includes(cat))s.categories.push(cat)
        })
      })
    const form=$('#modal form'),el=form.elements
    const update=()=>{
      const transfer=el.type.value==='Transfer'
      $('#transfer').hidden=!transfer;$('#ordinary').hidden=transfer
      el.opposite.parentElement.hidden=account(s,el.accountId.value)?.currency===account(s,el.other.value)?.currency
      const parts=[...form.querySelectorAll('[name=partAmount]')]
      el.category.disabled=!!parts.length
      try{$('#remainder').textContent=parts.length?'Remaining to split '+money(cents(el.amount.value||0)-sum(parts,p=>cents(p.value||0)),account(s,el.accountId.value).currency):''}
      catch{$('#remainder').textContent='Check the split amounts.'}
    }
    el.accountId.onchange=()=>{el.scope.value=account(s,el.accountId.value).scope||'Personal';update()}
    el.payee.onchange=()=>{
      if(id||el.type.value==='Transfer')return
      const previous=payees.find(p=>p.payee?.toLowerCase()===el.payee.value.toLowerCase()&&!p.transferId&&!p.splits?.length)
      const suggestion=applyRules(s,{payee:el.payee.value,category:previous?.category})
      if(suggestion.category)el.category.value=suggestion.category
      if(previous&&!el.amount.value){el.amount.value=dollars(Math.abs(previous.amount));el.type.value=previous.amount<0?'Payment':'Deposit'}
      update()
    }
    const list=()=>{$('#documents').innerHTML=attachments.map((d,i)=>`<div class="row between">${btn('downloadDoc',d.name,i,'link')+tool('removeDoc','Remove attachment','close',i)}</div>`).join('')}
    on('removeDoc',i=>{attachments.splice(+i,1);list()})
    on('downloadDoc',i=>{const d=attachments[+i];return window.finch?window.finch.saveAttachment(d.name,d.data):download(d.name,new Blob([Uint8Array.from(atob(d.data),c=>c.charCodeAt(0))]))})
    on('split',()=>{$('#parts').insertAdjacentHTML('beforeend',$('#parts').children.length?part():part({category:el.category.value})+part());update()})
    on('dropSplit',(_,el)=>{el.closest('.splitline').remove();update()})
    form.oninput=update;list();update()
  })
  on('reconcile',id=>{
    const a=account(s,id)
    if(!a)return modal('Reconcile account',select('Choose an account','accountId',accountOptions()),f=>ctx.action('reconcile',f.accountId),'Continue')
    modal('Reconcile '+a.name,`<div class="grid2">${field('Statement date','date',today(),'date','required')+field('Ending balance','ending','','text','placeholder="0.00" required')}</div><small>Use the signed statement balance. Select entries posted by that date. Investment activity is tracked separately.</small><div id="review"></div><div id="diff" class="row between"></div>`,
      f=>commit('Statement reconciled',()=>{
        const ids=selected()
        if(cents(f.ending)!==reconciled(s,id,f.date,ids))throw Error('The difference must be zero.')
        for(const t of s.transactions)if(ids.includes(t.id))t.status='R'
        a.reconciledThrough=f.date
      }),'Reconcile')
    const form=$('#modal form'),el=form.elements
    const selected=()=>[...form.querySelectorAll('[name=marked]:checked')].map(el=>el.value)
    const calculate=()=>{
      const n=reconciled(s,id,el.date.value,selected())
      try{$('#diff').innerHTML=`<b>Cleared ${money(n,a.currency)}</b><b>Difference ${money(cents(el.ending.value||0)-n,a.currency)}</b>`}catch{$('#diff').textContent='Check the statement balance.'}
    }
    const paint=()=>{
      $('#review').innerHTML=table(['Cleared','Date','Payee','Amount'],s.transactions.filter(t=>t.accountId===id&&t.status!=='R'&&t.date<=el.date.value).sort(descending).map(t=>tr(`<input type="checkbox" aria-label="Cleared" name="marked" value="${esc(t.id)}" ${t.status==='C'?'checked':''}>`,esc(t.date),esc(t.payee),money(t.amount,a.currency))))
      calculate()
    }
    el.date.onchange=paint;form.oninput=calculate;paint()
  })
}

export function register(ctx){
  const {state:s,view:v,activeId,on,render,commit,accountOptions,go}=ctx
  const a=account(s,activeId)
  const totals=new Map()
  if(a){
    let running=a.opening
    for(const t of s.transactions.filter(t=>t.accountId===a.id).sort((a,b)=>a.date.localeCompare(b.date))){
      running+=t.amount;totals.set(t.id,running)
    }
  }
  const rows=s.transactions.slice().reverse().filter(t=>
    (!a||a.id===t.accountId)&&(!v.status||v.status==='all'||(t.status||'-')===v.status)
    &&(!v.from||t.date>=v.from)&&(!v.to||t.date<=v.to)
    &&(!v.scope||v.scope==='All'||(t.scope||account(s,t.accountId).scope)===v.scope)
    &&(!v.q||[t.payee,t.memo,t.category,t.check,...(t.tags||[]),...(t.splits||[]).map(p=>p.category),dollars(t.amount),account(s,t.accountId).name].join(' ').toLowerCase().includes(v.q.toLowerCase())))
  const key=v.sort||'date'
  rows.sort((a,b)=>(v.asc?1:-1)*(key==='amount'?a.amount-b.amount:String(a[key]||'').localeCompare(String(b[key]||''))))
  const limit=v.limit||150
  const sortable=(label,k)=>btn('sort',label+(key===k?v.asc?' ↑':' ↓':''),k,'sort')
  on('sort',k=>{v.asc=v.sort===k?!v.asc:true;v.sort=k;render()})
  on('moreRows',()=>{v.limit=limit+250;render()})
  on('reset',()=>go('Transactions',activeId))
  on('filters',()=>modal('Filter register',`<div class="grid2">${field('From','from',v.from,'date')+field('Through','to',v.to,'date')+select('Status','status',option('all','Any',v.status)+option('-','Uncleared',v.status)+option('C','Cleared',v.status)+option('R','Reconciled',v.status))+select('Use for','scope',options(['All',...scopes],v.scope))}</div>`,f=>{Object.assign(v,f);close();render()},'Apply'))
  on('bulk',()=>{
    const ids=[...document.querySelectorAll('.pick:checked')].map(e=>e.value)
    if(!ids.length)return notify('Check the rows you want to change.')
    modal('Edit '+ids.length+' entries',`<small>Blank fields keep existing values. Category changes skip transfers and splits.</small>${field('Category','category','','text','list="cats"')+data('cats',s.categories)+field('Replace tags','tags')+select('Status','status',option('keep','Keep current')+statusOptions())+select('Scope','scope',options(['Keep current',...scopes]))}`,f=>commit('Entries updated',()=>{
      for(const t of s.transactions.filter(t=>ids.includes(t.id))){
        if(f.category&&!t.transferId&&!t.splits?.length)t.category=f.category
        if(f.tags)t.tags=tagList(f.tags)
        if(f.status!=='keep')t.status=f.status
        if(f.scope!=='Keep current')t.scope=f.scope
      }
      if(f.category&&!s.categories.includes(f.category))s.categories.push(f.category)
    }))
  })
  on('exportRegister',()=>download('Register.csv',csv([['Date','Account','Payee','Category','Memo','Check','Tags','Status','Currency','Amount'],...rows.map(t=>[t.date,account(s,t.accountId).name,t.payee,t.category,t.memo,t.check,t.tags?.join(','),t.status,account(s,t.accountId).currency,t.amount/100])])))
  on('markAll',(_,el)=>document.querySelectorAll('.pick').forEach(b=>b.checked=el.checked))
  on('cycle',id=>commit('Status updated',()=>{const t=s.transactions.find(t=>t.id===id);t.status=({'':'C',C:'R',R:''})[t.status||'']}))
  queueMicrotask(()=>{
    const input=$('#query')
    if(!input)return
    input.oninput=()=>{v.q=input.value;v.limit=150;const pos=input.selectionStart;render();$('#query').focus();$('#query').setSelectionRange(pos,pos)}
    $('#chooseAccount').onchange=e=>go('Transactions',e.target.value)
  })
  return `<section class="panel register">
  <div class="row between wrap"><div class="row wrap"><select aria-label="Account" id="chooseAccount">${option('','All accounts',activeId)+s.accounts.map(b=>option(b.id,b.name,activeId)).join('')}</select>
    ${a?`<strong>${money(worth(s,a),a.currency)}</strong>${tool('editAccount','Edit account','edit',a.id)}`:''}
    ${a&&['Loan','Mortgage'].includes(a.type)?btn('scheduleLoan','Loan schedule',a.id,'link'):''}
    ${a&&invest(a)?btn('go','Holdings','Investing','link'):''}</div>
    <div class="row wrap">${btn('reconcile','Reconcile',activeId,'btn small','check')+btn('import','Import',activeId,'btn small','upload')+btn('exportRegister','CSV','','btn small')}</div>
  </div>
  ${a&&invest(a)?'<p class="muted">Register balances exclude trades. See Investing for holdings and trade activity.</p>':''}
  <div class="row wrap filters"><input type="search" id="query" placeholder="Search payees, categories, tags or amounts" value="${esc(v.q)}">${btn('filters','Filters','','btn small')+btn('reset','Clear','','link')+btn('bulk','Bulk edit','','btn small')}<span class="muted">${rows.length} entries</span></div>
  ${table(['<input type="checkbox" aria-label="Select displayed" data-act="markAll">',sortable('Date','date'),'Check #',sortable('Payee','payee'),a?'Memo':'Account',sortable('Category','category'),'Clr',sortable('Amount','amount'),...(a?['Balance']:[])],rows.slice(0,limit).map(t=>tr(
    `<input type="checkbox" class="pick" aria-label="Select row" value="${esc(t.id)}">`,fmt(t.date,{month:'short',day:'numeric',year:'2-digit'}),esc(t.check),btn('editTx',t.payee||'Edit entry',t.id,'link')+(t.attachments?.length?' '+icon('file',14):'')+(t.tags?.length?`<small>${esc(t.tags.join(', '))}</small>`:''),
    esc(a?t.memo:account(s,t.accountId).name),esc(t.transferId?'↔ '+account(s,t.transferAccountId).name:t.splits?.length?'Split ('+t.splits.length+')':t.category),btn('cycle',t.status||'–',t.id,'status'),amount(t.amount,account(s,t.accountId).currency),...(a?[money(totals.get(t.id),a.currency)]:[]))))}
  ${rows.length>limit?btn('moreRows','Show more','','btn'):''}${a?`<div class="row between base"><span>Opening balance</span><b>${money(a.opening,a.currency)}</b></div>`:''}</section>`
}


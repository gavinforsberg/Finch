import {esc,icon,btn,fmt,money,amount,shift,month,monthName,today,account,grouped,net,lines,sum,descending,usd,worth,invest} from './ui.js'

const colors=['#108675','#497ee7','#efa84d','#9672d7','#53b6cb','#bac6d3']
function badge(t){
  const name=t.payee+' '+t.category
  const [glyph,c]=t.amount>0?['dollar',0]:/groc|whole foods/i.test(name)?['cart',0]:/transport|shell/i.test(name)?['car',1]:/dining/i.test(name)?['food',2]:/shop|amazon/i.test(name)?['bag',3]:/electric|ComEd/i.test(name)?['bolt',2]:/housing/i.test(name)?['home',1]:/internet/i.test(name)?['wifi',1]:/entertain/i.test(name)?['repeat',3]:['card',4]
  return `<span class="badge" style="--tint:${colors[c]}">${icon(glyph,17)}</span>`
}
function trend(ctx){
  const {state:s,on,view,render}=ctx
  const periods=['1M','3M','6M','1Y','All']
  const range=view.range||'6M'
  const end=today(),begin=range==='All'?[...s.transactions.map(t=>t.date),...s.trades.map(t=>t.date),shift(end,-1)].sort()[0]:shift(end,-[30,91,182,365][periods.indexOf(range)])
  const days=Math.round((Date.parse(end)-Date.parse(begin))/86400000)
  const count=Math.min(94,days)
  const dates=Array.from({length:count+1},(_,i)=>shift(begin,Math.round(days*i/count)))
  const values=dates.map(d=>net(s,d)),value=values.at(-1),change=value-values[0]
  const low=Math.min(...values),high=Math.max(...values)
  const gap=Math.max(100,(high-low)/3.6)
  const scale=10**Math.floor(Math.log10(gap)),step=Math.ceil(gap/scale*2)*scale/2
  const bottom=Math.floor(low/step)*step-(high===low?step:0)
  const divisions=Math.max(3,Math.ceil((high-bottom)/step))
  const top=bottom+step*divisions
  const x=i=>i/count*600
  const y=v=>8+162*(top-v)/(top-bottom)
  const path=values.reduce((d,v,i)=>{
    if(!i)return 'M0 '+y(v)
    const mx=(x(i)+x(i-1))/2
    return d+` C${mx} ${y(values[i-1])} ${mx} ${y(v)} ${x(i)} ${y(v)}`
  },'')
  const labels=Array.from({length:divisions+1},(_,i)=>top-i*step)
  const short=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2}).format(n/100)
  on('period',id=>{view.range=id;render()})
  const pct=values[0]?Math.abs(100*change/values[0]).toFixed(2)+'%':''
  const periodName=['past month','past 3 months','past 6 months','past year','all time'][periods.indexOf(range)]
  queueMicrotask(()=>{
    const chart=document.querySelector('#trend')
    if(!chart)return
    chart.onpointermove=e=>{
      const rect=chart.getBoundingClientRect()
      const i=Math.max(0,Math.min(count,Math.round(count*(e.clientX-rect.left)/rect.width)))
      const tip=chart.querySelector('output')
      tip.hidden=false
      tip.innerHTML=fmt(dates[i],{month:'short',day:'numeric',year:'numeric'})+'<br><strong>'+money(values[i])+'</strong>'
      tip.style.left=Math.min(rect.width-110,Math.max(0,x(i)/600*rect.width-55))+'px'
      tip.style.top=(y(values[i])/180*rect.height-62)+'px'
      const dot=chart.querySelector('.pointer')
      dot.style.left=x(i)/6+'%';dot.style.top=y(values[i])/1.8+'%'
    }
    chart.onpointerleave=()=>{chart.querySelector('output').hidden=true;const dot=chart.querySelector('.pointer');dot.style.left='100%';dot.style.top=y(value)/1.8+'%'}
  })
  return `<section class="panel netpanel">
    <div class="row between"><h2>Net worth</h2><div class="segments">${periods.map(p=>btn('period',p,p,p===range?'chosen':'')).join('')}</div></div>
    <div class="bigmoney">${money(value)}</div>
    <div class="row delta"><b class="${change>=0?'positive':'negative'}">${icon('up',15)}${money(Math.abs(change))} ${pct?'('+pct+')':''}</b><span>${periodName}</span></div>
    <div class="plot"><div id="trend">
      ${labels.map(n=>`<span class="gridline" style="top:${y(n)/1.8}%"><i>${short(n)}</i></span>`).join('')}
      <svg viewBox="0 0 600 180" preserveAspectRatio="none" role="img" aria-label="Net worth from ${money(values[0])} to ${money(value)}">
        <defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1cb28f" stop-opacity=".28"/><stop offset="100%" stop-color="#1cb28f" stop-opacity=".015"/></linearGradient></defs>
        <path d="${path} L600 170H0Z" fill="url(#shade)"/>
        <path d="${path}" fill="none" stroke="#0b9479" stroke-width="2.7" vector-effect="non-scaling-stroke"/>
      </svg><span class="pointer" style="top:${y(value)/1.8}%"></span><output hidden></output>
    </div><div class="row between axis">${Array.from({length:7},(_,i)=>fmt(dates[Math.round(count*i/6)],range==='6M'?{month:'short'}:days>300?{month:'short',year:'2-digit'}:undefined)).map(x=>`<span>${x}</span>`).join('')}</div></div>
  </section>`
}

function spending(ctx){
  const {state:s,on,view,render}=ctx
  on('spendPeriod',(_,el)=>{el.onchange=()=>{view.spend=el.value;render()}})
  const m=view.spend||month(today())
  const rows=lines(s,m,month(m,1,0)).filter(t=>t.amount<0)
  const total=-sum(rows,t=>t.amount)
  const data=grouped(rows,t=>t.category.split(':')[0]).map(([k,n])=>[k,-n])
  if(data.length>6)data.push(['Other',sum(data.splice(5),a=>a[1])])
  let at=0
  const arcs=data.map(([,v],i)=>{
    const share=v/total*100
    const arc=`<circle fill="none" stroke="${colors[i]}" stroke-width="16" cx="60" cy="60" r="49" pathLength="100" stroke-dasharray="${Math.max(0,share-.52)} 100" stroke-dashoffset="${-at}" transform="rotate(-90 60 60)"/>`
    at+=share;return arc
  }).join('')
  return `<section class="panel spending"><div class="row between"><h2>Spending</h2><select data-act="spendPeriod" aria-label="Spending month" class="subselect">${Array.from({length:12},(_,i)=>month(today(),-i)).map((d,i)=>`<option value="${d}" ${d===m?'selected':''}>${i?monthName(d):'This month'}</option>`).join('')}</select></div>
    <div class="donutrow"><div class="donut"><svg viewBox="0 0 120 120"><circle fill="none" stroke="#f0f3f5" stroke-width="16" cx="60" cy="60" r="49"/>${arcs}</svg><div><span>Total spent</span><strong>${money(total,'USD',0)}</strong></div></div>
    <div class="legend">${data.map(([k,n],i)=>`<div><i style="background:${colors[i]}"></i><span title="${esc(k)}">${esc(k)}</span><strong>${money(n)}</strong></div>`).join('')||'<span class="muted">No spending recorded</span>'}</div></div>
    <button class="cardlink" data-act="spendingReport" data-id="${m}">View spending report ${icon('arrow',16)}</button></section>`
}

export function dashboard(ctx){
  const {state:s,on,go}=ctx
  const recent=s.transactions.slice().reverse().sort(descending).slice(0,6)
  const bills=s.bills.slice().sort((a,b)=>a.date.localeCompare(b.date)).slice(0,5)
  on('spendingReport',m=>go('Reports','',{report:{period:'Custom',start:m,end:month(m,1,0)}}))
  return `${!s.accounts.length?`<section class="panel row between"><div><h2>Set up your accounts</h2><p class="muted">Start with your current balance or import a statement after adding an account.</p></div>${btn('editAccount','Add account','','btn primary','plus')}</section>`:''}
  <div class="dash">
  ${trend(ctx)}${spending(ctx)}
  <section class="panel recent">
    <div class="row between"><h2>Recent transactions</h2>${btn('go','View all','Transactions','link')}</div>
    <div class="activity">${recent.map(t=>`<button data-act="editTx" data-id="${esc(t.id)}">${badge(t)}<span class="payee">${esc(t.payee||t.category)}<small>${esc(account(s,t.accountId).name)}</small></span><span class="category">${esc(t.splits?.length?'Split':t.category||'Uncategorized')}</span><span class="date">${t.date===today()?'Today':fmt(t.date)}</span>${amount(t.amount,account(s,t.accountId).currency)}</button>`).join('')||'<div class="empty">No transactions yet</div>'}</div>
  </section>
  <section class="panel upcoming">
    <div class="row between"><h2>Upcoming bills & income</h2>${btn('go','View all','Bills & Income','link')}</div>
    <div class="activity">${bills.map(t=>`<button data-act="editBill" data-id="${esc(t.id)}"><span class="datebox"><small>${fmt(t.date,{month:'short'})}</small>${+t.date.slice(-2)}</span><span class="payee">${esc(t.payee)}<small>${esc(t.freq)}${t.date<today()?' · Overdue':''}</small></span>${amount(t.amount,account(s,t.accountId)?.currency)}${icon('next',15)}</button>`).join('')||'<div class="empty">No upcoming reminders</div>'}</div>
    ${btn('editBill','Add reminder','','link','plus')}
  </section></div>`
}

export function investing(ctx){
  const {state:s,view,on,render,commit}=ctx
  const {portfolio,cents}=ctx.ledger
  const {modal,options,field,select,option,table,tr,dollars,tabs}=ctx
  const accounts=s.accounts.filter(invest)
  if(!accounts.length)return `<section class="panel"><h2>Investment accounts</h2><p>Start with a brokerage, IRA, 401k or HSA account.</p>${btn('editAccount','Add investment account','Brokerage','btn primary','plus')}</section>`
  const a=accounts.find(a=>a.id===view.invest)||accounts[0]
  const p=portfolio(s,a.id,today()),m=n=>money(n,a.currency)
  const trades=s.trades.filter(t=>t.accountId===a.id).sort(descending)
  on('choosePortfolio',id=>{view.invest=id;render()})
  on('trade',id=>{
    const t=trades.find(t=>t.id===id)||{}
    modal(id?'Edit trade':'Record trade',
      `<div class="grid2">${select('Activity','action',options(['buy','sell','dividend','split'],t.action))}${field('Trade date','date',t.date||today(),'date','required')+field('Symbol','symbol',t.symbol,'text','required maxlength="18"')+field('Shares or split multiplier','quantity',t.quantity,'number','min="0" step="0.000001"')+field('Unit price or total dividend','price',dollars(t.price??t.amount))+field('Fees','fee',dollars(t.fee||0))}</div>
       <span class="muted">For a 2-for-1 split enter 2 shares. Dividends use only the total and fees.</span>${id?btn('deleteTrade','Delete trade',id,'link negative'):''}`,
      f=>commit('Trade saved',()=>{
        const trade={id:id||ctx.uid(),accountId:a.id,date:f.date,action:f.action,symbol:f.symbol.trim().toUpperCase(),fee:cents(f.fee||0),quantity:f.quantity||0}
        if(f.action==='dividend')trade.amount=cents(f.price)
        else if(f.action!=='split')trade.price=cents(f.price)
        if(id)s.trades[s.trades.indexOf(t)]=trade
        else s.trades.push(trade)
        if(f.action==='split')delete s.prices[trade.symbol]
        portfolio(s,a.id)
      }))
  })
  on('deleteTrade',id=>commit('Trade removed',()=>{s.trades=s.trades.filter(t=>t.id!==id);portfolio(s,a.id)}))
  on('quote',symbol=>modal('Update '+symbol,field('Current share price','price',dollars(s.prices[symbol]),'number','required min="0" step=".01"')+'<small>Updates the symbol across all accounts. Use the same quote currency for each holding.</small>',f=>commit('Quote updated',()=>{s.prices[symbol]=cents(f.price);s.priceDate=today()})))
  return `<div class="row between"><div class="tabs">${accounts.map(b=>btn('choosePortfolio',b.name,b.id,b===a?'active':'')).join('')}</div>${btn('trade','Record trade','','btn primary','plus')}</div>
  <section class="panel"><div class="summary">${[['Total value',m(worth(s,a))],['Cash',m(worth(s,a)-p.value)],['Cost basis',m(p.basis)],['Total gain',m(p.performance)],['Simple return',p.returnPct.toFixed(2)+'%']].map(([k,v])=>`<div><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>
  <p class="muted">Cash includes trade proceeds, fees and dividends. Return uses cumulative gain divided by purchases. Prices default to the latest trade.</p></section>
  <section class="panel"><h2>Holdings & lots</h2>${table(['Symbol','Shares','Price','Market value','Basis','Unrealized',''],p.holdings.map(h=>tr(`<details><summary>${esc(h.symbol)}</summary>${h.lots.map(l=>`<p>${l.date} · ${l.quantity} shares · ${m(l.basis)}</p>`).join('')}</details>`,h.quantity,m(h.price),m(h.value),m(h.basis),m(h.unrealized),btn('quote','Update price',h.symbol,'link'))))}</section>
  <section class="panel"><h2>Realized gains · FIFO</h2>${table(['Symbol','Acquired','Sold','Shares','Gain','Term'],p.gains.map(g=>tr(esc(g.symbol),g.acquired,g.sold,g.quantity,m(g.gain),g.term)))}</section>
  <section class="panel"><h2>Activity</h2>${table(['Date','Symbol','Type','Shares','Price / dividend','Fees'],trades.map(t=>tr(btn('trade',t.date,t.id,'link'),esc(t.symbol),esc(t.action),esc(t.quantity),m(t.price??t.amount??0),m(t.fee))))}</section>`
}

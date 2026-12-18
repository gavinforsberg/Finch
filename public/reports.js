import {
  esc, uid, today, shift, month, fmt, money, sum, account, usd, worth, lines, grouped,
  field, select, option, options, check, btn, tabs, table, tr, close, modal, download, csv, print
} from './ui.js'
import { portfolio } from './ledger.js'
import { xlsx } from './xlsx.js'

const kinds = ['Spending', 'Income & expenses', 'Cash flow', 'Net worth']
const periods = ['This month', 'Last month', 'Year to date', 'Last year', 'Last 12 months']
const groups = ['Category', 'Payee', 'Tag']
const comparisons = ['Previous period', 'Previous year', 'None']
const scopes = ['All', 'Personal', 'Business', 'Rental']
const palette = ['#087b67', '#517ade', '#e99943', '#9571cf', '#d55e6d', '#39a9ad', '#95a9b7']
const shortDate = d => fmt(d, { month:'short', day:'numeric', year:'numeric' })
const spanText = ([a,b]) => `${shortDate(a)} – ${shortDate(b)}`
const metric = (title, value, detail='') => `<div><span>${esc(title)}</span><b>${money(value)}</b><span>${esc(detail)}</span></div>`
const num = n => `<span class="num">${money(n)}</span>`
const delta = n => `<span class="num ${n<0?'negative':''}">${n>0?'+':''}${money(n)}</span>`
const accountScope = a => a?.scope || 'Personal'
const scopeOf = (s,t) => t.scope || accountScope(account(s,t.accountId))
const days = (a,b) => Math.round((Date.parse(b)-Date.parse(a))/86400000)+1

function reportRange(config, day = today()) {
  switch (config.period) {
    case 'Last month': return [month(day,-1), month(day,0,0)]
    case 'Year to date': return [day.slice(0,4)+'-01-01', day]
    case 'Last year': return [(+day.slice(0,4)-1)+'-01-01', (+day.slice(0,4)-1)+'-12-31']
    case 'Last 12 months': return [month(day,-11), day]
    case 'Custom': return [config.start, config.end]
    default: return [month(day), month(day,1,0)]
  }
}

export function previousRange([start,end], compare) {
  if (compare === 'None') return null
  if (compare === 'Previous year') {
    return [start,end].map(d => {
      const target = (Number(d.slice(0,4))-1) + d.slice(4)
      return target.endsWith('02-29') && new Date(target).getUTCDate() !== 29
        ? target.slice(0,-2)+'28' : target
    })
  }
  // Whole months compare with whole months even when the month lengths differ.
  if (start.endsWith('-01') && end === month(end,1,0)) {
    const count = (+end.slice(0,4)- +start.slice(0,4))*12 + +end.slice(5,7)- +start.slice(5,7)+1
    return [month(start,-count),shift(start,-1)]
  }
  return [shift(start,-days(start,end)),shift(start,-1)]
}

function intervals([start,end]) {
  const length = days(start,end)
  const result = []
  for (let from=start; from<=end;) {
    const to = length<=10 ? from : length<=63 ? shift(from,6)
      : length<1461 ? month(from,1,0) : from.slice(0,4)+'-12-31'
    result.push([from,to<end?to:end])
    if (to>=end) break
    from=shift(to,1)
  }
  return result
}

function spending(rows, group) {
  const debits = rows.filter(t=>t.amount<0)
  if (group !== 'Tag') {
    return grouped(debits.map(t=>({...t, amount:-t.amount})),
      t=>group==='Payee' ? t.payee || 'No payee' : t.category)
  }
  // Allocate each debit across its distinct tags without multiplying the total.
  const parts = debits.flatMap(t=>{
    const tags = [...new Set((t.tags || []).filter(Boolean))]
    if (!tags.length) tags.push('Untagged')
    const each = Math.floor(-t.amount/tags.length)
    const extra = -t.amount%tags.length
    return tags.map((tag,i)=>({tag,amount:each+(i<extra?1:0)}))
  })
  return grouped(parts,t=>t.tag)
}

function flowRows(state,config,[start,end]) {
  const includes = tx => (!config.accountId || tx.accountId===config.accountId)
    && (config.scope==='All' || scopeOf(state,tx)===config.scope)
  if (config.kind !== 'Cash flow') {
    return lines(state,start,end,config.scope).filter(includes)
  }
  // A paycheck is one net deposit here. A transfer counts only across the selection boundary.
  const selected = state.transactions.filter(t=>t.date>=start && t.date<=end && includes(t))
  const ids = new Set(selected.map(t=>t.id))
  return selected.filter(t=>!t.transferId || !ids.has(t.transferId))
    .map(t=>({...t, amount:usd(state,t.accountId,t.amount)}))
}

function totals(rows) {
  const income = sum(rows,t=>Math.max(0,t.amount))
  const out = sum(rows,t=>Math.max(0,-t.amount))
  return {income,out,net:income-out}
}

export function reportData(state,settings={},day=today()) {
  const config = {kind:kinds[0],group:groups[0],scope:'All',accountId:'',period:periods[0],compare:comparisons[0],...settings}
  const range = reportRange(config,day)
  const previous = previousRange(range, config.compare)
  const accounts = state.accounts.filter(a=>(!config.accountId || config.accountId===a.id)
    && (config.scope==='All' || accountScope(a)===config.scope))
  const base = {config,range,previous}
  if (config.kind==='Net worth') {
    const at = date => sum(accounts,a=>usd(state,a.id,worth(state,a,date)))
    const series = intervals(range).map(([,end])=>({end,value:at(end)}))
    return {...base,series,total:series.at(-1).value,opening:at(shift(range[0],-1)),
      baseline:previous ? at(previous[1]) : null}
  }
  const current = flowRows(state,config,range)
  const before = previous ? flowRows(state,config,previous) : []
  const now = totals(current)
  const prior = totals(before)
  if (config.kind==='Spending') {
    const a = new Map(spending(current,config.group))
    const b = new Map(spending(before,config.group))
    const rows = [...new Set([...a.keys(),...b.keys()])].map(key=>({
      key,value:a.get(key) || 0, prior:b.get(key) || 0
    }))
    return {...base,rows,total:now.out,baseline:prior.out}
  }
  const series = intervals(range).map(([from,end])=>({
    from, end, ...totals(current.filter(t=>t.date>=from && t.date<=end))
  }))
  return {...base,series,now,prior,total:now.net,baseline:prior.net}
}

function ring(rows,total) {
  const active = rows.filter(r=>r.value>0)
  if (!total) return '<p class="muted">There are no expenses in this period.</p>'
  const segments = active.slice(0,6)
  if (active.length>6) segments.push({key:'All others',value:sum(active.slice(6),r=>r.value)})
  let percent=0
  const gradient = segments.map(({value},i)=>{
    const start=percent
    percent += 100*value/total
    return `${palette[i]} ${start}% ${percent}%`
  }).join(',')
  return `<div class="rp-wheel"><div class="rp-ring" aria-hidden="true" style="background:conic-gradient(${gradient})"><div><span>Total spent</span><b>${money(total)}</b></div></div>
    <div class="rp-key">${segments.map(({key,value},i)=>`<div><i style="background:${palette[i]}"></i><span>${esc(key)}</span><b>${money(value)}</b><small>${(100*value/total).toFixed(1)}%</small></div>`).join('')}</div></div>`
}

function chart(series,kind) {
  const paired = kind==='Income & expenses'
  const values = series.map(r=>r.value ?? r.net)
  const max = Math.max(...values)
  const min = Math.min(...values)
  const ceil = Math.max(1,...series.flatMap(r=>[r.income || 0,r.out || 0]))
  const x = i => 20+(series.length===1?360:720*i/(series.length-1))
  const y = n => max===min?77:15+124*(max-n)/(max-min)
  const grid = [15,77,139].map(h=>`<path d="M0 ${h}H760" stroke="#dfe7eb" />`).join('')
  const line = `<polyline points="${values.map((v,i)=>`${x(i)},${y(v)}`).join(' ')}" fill="none" stroke="#087b67" stroke-width="3"/>
    ${values.map((v,i)=>`<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="#087b67"><title>${shortDate(series[i].end)} · ${money(v)}</title></circle>`).join('')}`
  const bars = series.map((r,i)=>{
    const width=Math.min(32,205/series.length), center=760*(i+.5)/series.length
    return [r.income,r.out].map((n,j)=>{
      const h=(n||0)*132/ceil
      return `<rect x="${center+(j?1:-width-1)}" y="${147-h}" height="${h}" width="${width}" rx="2" fill="${j?palette[2]:palette[0]}"><title>${shortDate(r.end)} · ${j?'Expenses':'Income'} ${money(n||0)}</title></rect>`
    }).join('')
  }).join('')
  return `<div class="rp-trend"><div class="row between muted">${paired?'<span>Income in green · Expenses in orange</span>':`<span>Low ${money(min)}</span><span>High ${money(max)}</span>`}</div>
    <svg viewBox="0 0 760 156" preserveAspectRatio="none" aria-hidden="true">${grid}${paired?bars:line}</svg>
    <div class="row between muted"><span>${shortDate(series[0].end)}</span><span>${shortDate(series.at(-1).end)}</span></div></div>`
}

function reportBody(data) {
  const {config:c,range,previous,total,baseline}=data
  const compare=!!previous
  const heading = c.kind==='Spending' ? 'Spending by '+c.group.toLowerCase() : c.kind
  const intro = `<h2>${esc(heading)}</h2><p class="muted">${spanText(range)}${compare?' compared with '+spanText(previous):''}</p>`
  const versus = metric('Previous',baseline || 0) + metric('Change',total-baseline)
  let headers, rows, values, summary, note
  if (c.kind==='Spending') {
    headers=[c.group,'Spending','Share',...(compare?['Previous','Change']:[])]
    rows=data.rows.map(r=>tr(esc(r.key),num(r.value),total?(100*r.value/total).toFixed(1)+'%':'—',
      ...(compare?[num(r.prior),delta(r.value-r.prior)]:[])))
    values=data.rows.map(r=>[r.key,r.value/100,total?(100*r.value/total).toFixed(2)+'%':'',...(compare?[r.prior/100,(r.value-r.prior)/100]:[])])
    summary=ring(data.rows,total)+(compare?`<div class="rp-metrics">${metric('This period',total)}${versus}</div>`:'')
    note='Spending includes negative category entries and excludes transfers.'
    if (c.group==='Tag') note+=' Multiple tags share each amount equally, with any extra cents assigned in tag order.'
  } else if (c.kind==='Net worth') {
    headers=['As of','Net worth','Change']
    const change=i=>data.series[i].value-(i?data.series[i-1].value:data.opening)
    rows=data.series.map((r,i)=>tr(shortDate(r.end),num(r.value),delta(change(i))))
    values=data.series.map((r,i)=>[r.end,r.value/100,change(i)/100])
    summary=`<div class="rp-metrics">${metric('Ending net worth',total)}${compare?versus:metric('Opening',data.opening)+metric('Change',total-data.opening)}</div>`+chart(data.series,c.kind)
    note='Scope uses the account setting. Historical estimates use the last trade price, opening balances and current exchange rates.'
  } else {
    const flow=c.kind==='Cash flow'
    headers=['From','Through',flow?'Deposits':'Income',flow?'Payments':'Expenses','Net']
    rows=data.series.map(r=>tr(shortDate(r.from),shortDate(r.end),num(r.income),num(r.out),delta(r.net)))
    values=data.series.map(r=>[r.from,r.end,r.income/100,r.out/100,r.net/100])
    const label=(key)=>compare?'Previous '+money(data.prior[key]):''
    summary=`<div class="rp-metrics">${metric(headers[2],data.now.income,label('income'))}${metric(headers[3],data.now.out,label('out'))}${metric('Net',total,label('net'))}</div>`+chart(data.series,c.kind)
    note=flow?'Cash flow uses net register amounts and includes transfers across the selected accounts.':
      'Income and expenses use individual split categories and exclude transfers.'
  }
  return {heading,body:`${intro}${summary}${table(headers,rows)}<p class="muted rp-note">${note}</p>`,
    output:[[heading,...range],...(compare?[['Compared with',...previous]]:[]),headers,...values]}
}

export function reports({state,view,on,commit,render}) {
  // Home opens this report with the month selected on the spending chart.
  const linkedRange=view.from && view.to ? {period:'Custom',start:view.from,end:view.to} : {}
  const data=reportData(state,view.report ?? linkedRange)
  const {config:c,range}=data
  const {heading,body,output}=reportBody(data)
  const apply=patch=>{view.report={...c,...patch}; close(); render()}
  const saved=state.reports || []
  on('rp-kind',kind=>apply({kind}))
  on('rp-group',group=>apply({group}))
  on('rp-period',period=>apply({period}))
  on('rp-custom',()=>modal('Customize report',`
    <div class="grid2">${field('From','start',range[0],'date','required min="1800-01-01" max="9998-12-31"')}
    ${field('Through','end',range[1],'date','required min="1800-01-01" max="9998-12-31"')}</div>
    ${select('Compare with','compare',options(comparisons,c.compare))}
    ${select('Account','accountId',option('','All accounts',c.accountId)+state.accounts.map(a=>option(a.id,a.name,c.accountId)).join(''))}
    ${select('Scope','scope',options(scopes,c.scope))}`,f=>{
    if(f.start>f.end) throw Error('The start date must come before the end date.')
    const period=f.start===range[0] && f.end===range[1] ? c.period : 'Custom'
    apply({...f,period})
  },'Apply'))
  on('rp-save',()=>modal('Save report',field('Name','name',`${heading} · ${c.period}`,'text','required maxlength="100"'),
    async f=>{
      if(!f.name.trim()) throw Error('Give this report a name.')
      await commit('Save report',()=>{(state.reports??=[]).push({id:uid(),name:f.name.trim(),config:c})})
    },'Save report'))
  on('rp-load',id=>{
    const found=saved.find(r=>r.id===id)
    if (found) apply(found.config)
  })
  on('rp-remove',id=>modal('Remove saved report',`<p>Remove ${esc(saved.find(r=>r.id===id)?.name)} from saved reports?</p>`,
    async()=>commit('Remove report',()=>{state.reports=saved.filter(r=>r.id!==id)}),'Remove'))
  const selection=`${account(state,c.accountId)?.name || 'All accounts'} · ${c.scope==='All'?'All scopes':c.scope} · USD`
  on('rp-print',()=>print('Finch financial report',`<section class="rp-output"><p>${esc(selection)}</p>${body}</section>`))
  on('rp-csv',()=>download(`Finch-${c.kind}-${range[1]}.csv`,csv([[selection],...output])))
  on('rp-excel',()=>{
    const headerRow=data.previous?4:3
    const rows=[[selection],...output]
    const formats=c.kind==='Spending' ? ['', 'money', 'percent', 'money', 'money']
      : c.kind==='Net worth' ? ['', 'money', 'money'] : ['', '', 'money', 'money', 'money']
    if (c.kind==='Spending' && data.total) {
      data.rows.forEach((r,i)=>{
        const cells=rows[headerRow+i].slice()
        cells[2]=r.value/data.total
        rows[headerRow+i]=cells
      })
    }
    download(`Finch-${c.kind}-${range[1]}.xlsx`,xlsx(rows,{name:heading,headerRow,formats}))
  })
  return `<div class="rp-page">
    <div class="row between rp-toolbar">${tabs('rp-kind',kinds,c.kind)}
      <div class="row">${btn('rp-save','Save report','','btn small')}${btn('rp-excel','Excel','','btn small')}${btn('rp-csv','CSV','','btn small')}${btn('rp-print','Print / PDF','','btn small')}</div></div>
    ${saved.length?`<div class="row rp-saved"><strong>Saved</strong>${saved.map(r=>`<span>${btn('rp-load',r.name,r.id,'link')}${btn('rp-remove','×',r.id,'link')}</span>`).join('')}</div>`:''}
    <section class="panel rp-output">
      <div class="row between rp-toolbar"><div class="row rp-dates">${periods.map(p=>btn('rp-period',p,p,p===c.period?'btn small primary':'btn small')).join('')}</div>${btn('rp-custom','Customize','','btn small','gear')}</div>
      <div class="row between rp-toolbar"><span class="muted">${esc(selection)}</span>${c.kind==='Spending'?tabs('rp-group',groups,c.group):''}</div>
      ${body}
    </section>
  </div>`
}

// TXF V042 field types and reference numbers:
// https://taxdataexchange.org/docs/txf/v042/reference-numbers-by-number.html
// https://taxdataexchange.org/docs/txf/v042/form-1099-b.html
const taxCodes = new Map()
function registerLines(form, entries) {
  const scope=form==='Schedule C'?'Business':form==='Schedule E'?'Rental':'Personal'
  for (const [code,label] of Object.entries(entries)) taxCodes.set(code,{code,form,label,scope})
}
registerLines('W-2',{
  460:'Gross wages',461:'Federal withholding',462:'Social Security withheld',
  463:'Local withholding',464:'State withholding',480:'Medicare withheld'
})
registerLines('1040',{257:'Miscellaneous income',268:'Federal estimated payments',286:'Dividend income'})
registerLines('1099-INT',{287:'Taxable interest'})
registerLines('Schedule A',{
  273:'Medicine',275:'State taxes',276:'Real estate taxes',280:'Cash donations',
  283:'Home mortgage interest (1098)',484:'Medical services',485:'Noncash donations'
})
registerLines('Schedule C',{
  293:'Sales and receipts',295:'Cost of goods sold',296:'Returns',297:'Employee wages',
  298:'Professional services',300:'Business property rent',301:'Supplies',302:'Other expenses',
  303:'Other income',304:'Advertising',306:'Vehicles',307:'Commissions',310:'Insurance',
  313:'Office expenses',315:'Repairs',316:'Taxes and licenses',317:'Travel',318:'Utilities',685:'Contractors'
})
registerLines('Schedule E',{
  326:'Rent collected',327:'Royalties',328:'Advertising',329:'Vehicles and travel',
  330:'Cleaning',331:'Commissions',332:'Insurance',333:'Professional services',334:'Mortgage interest',
  336:'Repairs',337:'Supplies',338:'Taxes',339:'Utilities',341:'Other expenses',502:'Property management'
})

export function taxData(state,year) {
  const start=year+'-01-01', end=year+'-12-31'
  const properties=new Set((state.extras?.properties || []).map(p=>p.name))
  const entries=new Map()
  const unmapped=new Set()
  const nonUSD = new Set()
  const domestic=a=>(a?.currency || 'USD')==='USD'
  for (const t of lines(state,start,end)) {
    const a=account(state,t.accountId)
    if (!domestic(a)) { nonUSD.add(t.accountId); continue }
    const scope=scopeOf(state,t)
    const mapped=taxCodes.get(String(state.taxMap?.[t.category] ?? ''))
    const line=mapped?.scope===scope?mapped:null
    if (!line) unmapped.add(t.category)
    const form=line?.form || (scope==='Business'?'Schedule C':scope==='Rental'?'Schedule E':'')
    if (!form) continue
    let source=''
    if (form==='Schedule E') {
      const tags=[...new Set((t.tags || []).filter(tag=>properties.has(tag)))]
      source=tags.length===1?tags[0]:'Unassigned'
    } else if (form==='W-2' || line?.code==='287' || line?.code==='286') {
      source=t.payee || a.name
    }
    const code=line?.code || ''
    const key=JSON.stringify([form,code,source,t.category])
    if (!entries.has(key)) entries.set(key,{
      form,code,source,category:t.category,label:line?.label || 'Unmapped',amount:0,count:0
    })
    const row=entries.get(key)
    row.amount+=t.amount
    row.count++
  }
  const rows=[...entries.values()].sort((a,b)=>
    a.form.localeCompare(b.form) || a.source.localeCompare(b.source) || a.label.localeCompare(b.label))
  const gains=[]
  for (const a of state.accounts.filter(a=>a.type==='Brokerage')) {
    if (!domestic(a)) {
      if (state.trades.some(t=>t.accountId===a.id && t.action==='sell' && t.date>=start && t.date<=end)) nonUSD.add(a.id)
      continue
    }
    for (const g of portfolio(state,a.id,end).gains) {
      if (g.sold>=start) gains.push({...g,accountName:a.name})
    }
  }
  return {year,rows,gains,unmapped:[...unmapped],foreign:nonUSD.size}
}

const ascii = text => String(text).normalize('NFKD').replace(/[^\x20-\x7e]|\^/g,' ').replace(/\s+/g,' ').trim()
const usDate = text => [text.slice(5,7),text.slice(8,10),text.slice(0,4)].join('/')
function amountField(n) {
  if (!Number.isSafeInteger(n)) throw Error('A TXF amount exceeds the supported range.')
  return '$'+(n<0?'-':'')+Math.trunc(Math.abs(n)/100)+'.'+String(Math.abs(n)%100).padStart(2,'0')
}

/** Only export covered, unadjusted sales after confirmation against the broker statement. */
export function txf(data, {includeSales=false, includeLines=true, generated=today()}={}) {
  const output=['V042','AFinch 0.1', 'D'+usDate(generated),'^']
  const records=new Map(), copies=new Map(), numbers=new Map()
  if (includeLines) for (const row of data.rows) {
    if (!taxCodes.has(row.code)) continue
    let copy=1
    if (row.form==='W-2' || row.form==='Schedule E') {
      if (!copies.has(row.form)) copies.set(row.form,new Map())
      const forms=copies.get(row.form)
      if (!forms.has(row.source)) {
        if (forms.size>=255) throw Error('TXF allows up to 255 copies of each form.')
        forms.set(row.source,forms.size+1)
        if (row.form==='W-2' || row.source!=='Unassigned') {
          output.push('TS',row.form==='W-2'?'N466':'N342','C'+forms.size,'L1','P'+(ascii(row.source)||'Review'),'^')
        }
      }
      copy=forms.get(row.source)
    }
    // Format 3 reports one described amount per payer or expense category.
    const description = ['286','287'].includes(row.code) ? row.source
      : ['302','341'].includes(row.code) ? row.category : ''
    const key=JSON.stringify([row.code,copy,description])
    if (!records.has(key)) records.set(key,{code:row.code,copy,description,amount:0})
    records.get(key).amount+=row.amount
  }
  for (const {code,copy,description,amount} of records.values()) {
    const key=code+'/'+copy
    const line=(numbers.get(key)||0)+1
    numbers.set(key,line)
    output.push('TS','N'+code,'C'+copy,'L'+line,amountField(amount))
    if (description) output.push('P'+(ascii(description)||'Review'))
    output.push('^')
  }
  if (includeSales) for (const g of data.gains) {
    output.push('TD',g.term==='short'?'N321':'N323','C1','L1',`P${g.quantity} ${ascii(g.symbol)}`,
      'D'+usDate(g.acquired),'D'+usDate(g.sold),amountField(g.basis),amountField(g.proceeds),'^')
  }
  if (output.length===4) throw Error('Select mapped lines or confirmed sales to export.')
  return output.join('\r\n')+'\r\n'
}

function taxMappings(state,commit) {
  const categories=[...new Set([...(state.categories || []),...Object.keys(state.taxMap || {}),
    ...lines(state).map(t=>t.category)])].sort((a,b)=>a.localeCompare(b))
  const menu=categories.map((category,i)=>{
    const selected=String(state.taxMap?.[category] || '')
    const choices=option('','Unmapped',selected)+[...taxCodes.values()].map(({code,form,label})=>
      option(code,`${form} · ${label} (N${code})`,selected)).join('')
    return select(category,'map'+i,choices)
  }).join('')
  modal('Map categories to tax lines',`<p>Mappings apply to every year. Schedule C uses Business entries and Schedule E uses Rental entries. Other lines use Personal entries. Map wages to gross pay only.</p>
    <div class="rp-mapping">${menu || '<p>Add a category first.</p>'}</div>`,
    async f=>commit('Update tax categories',()=>{
      state.taxMap=Object.fromEntries(categories.map((category,i)=>[category,f['map'+i]]).filter(([,code])=>taxCodes.has(code)))
    }),'Save mappings')
}

function taxExport(data) {
  const count=data.rows.filter(t=>t.code).length
  if (!count && !data.gains.length) {
    return modal('No TXF entries','<p>Map a category with activity this year or record a sale in a USD brokerage account.</p>')
  }
  const linesChoice=count?check(`Export ${count} mapped category totals`,'mapped',true):''
  const saleChoice=data.gains.length?`<p>Form 8949 boxes A and D cover sales where the broker reported basis to the IRS. Compare each lot with Form 1099-B first.</p>
    ${check(`Include all ${data.gains.length} lots. I verified reported basis and no adjustments for every sale.`,'sales')}`:''
  modal('Export '+data.year+' TXF',`<p>Review the imported figures in your desktop tax software. This file contains unencrypted financial information.</p>
    ${linesChoice}${saleChoice}
    <p class="muted">Includes USD entries only. Schedule C combines one business. Schedule E groups rentals by property tag and combines unassigned entries. Employer names use register payees.</p>`,
    f=>{
      const file=txf(data,{includeSales:!!f.sales,includeLines:!!f.mapped})
      download(`Finch-${data.year}.txf`,new Blob([file],{type:'text/plain;charset=us-ascii'}))
      close()
    },'Download TXF')
}

function taxBody(data,tab) {
  const {year,rows,gains}=data
  const isD=tab==='Schedule D'
  const isSummary=tab==='Tax summary'
  const visible=rows.filter(r=>isSummary?r.code:r.form===tab)
  const net=sum(gains,g=>g.gain)
  const output=[[tab,year,'USD']]
  let content=''
  if (isD) {
    const headers=['Account','Security','Acquired','Sold','Term','Basis','Proceeds','Gain / loss']
    const short=sum(gains.filter(g=>g.term==='short'),g=>g.gain)
    content=`<div class="rp-metrics">${metric('Short-term',short)}${metric('Long-term',net-short)}${metric('Realized gains',net)}</div>`
    content+=table(headers,gains.map(g=>tr(esc(g.accountName),`${g.quantity} ${esc(g.symbol)}`,g.acquired,g.sold,g.term,num(g.basis),num(g.proceeds),delta(g.gain))))
    content+='<p class="muted rp-note">FIFO lots in USD brokerage accounts only. Verify your broker’s basis and adjustments, including wash sales, separately.</p>'
    output.push(headers,...gains.map(g=>[g.accountName,`${g.quantity} ${g.symbol}`,g.acquired,g.sold,g.term,g.basis/100,g.proceeds/100,g.gain/100]))
  } else {
    const headers=['Form','Tax line','Category','Source','Entries','Amount']
    const {income,out,net:balance}=totals(visible)
    content=`<div class="rp-metrics">${metric(isSummary?'Positive totals':'Income',income)}${metric(isSummary?'Negative totals':'Expenses',-out)}${isSummary?metric('Realized gains',net):metric('Net activity',balance)}</div>`
    content+=table(headers,visible.map(r=>tr(esc(r.form),esc(r.code?`${r.label} · N${r.code}`:r.label),
      esc(r.category),esc(r.source || '—'),r.count,num(r.amount))))
    output.push(headers,...visible.map(r=>[r.form,r.code?`${r.label} · N${r.code}`:r.label,r.category,r.source,r.count,r.amount/100]))
    if (isSummary) {
      output.push(['Schedule D','Realized gains','','',gains.length,net/100])
      content+='<p class="muted rp-note">Summary totals use mapped register categories. Schedule D shows brokerage sales separately. Trade dividends require separate review.</p>'
      if (data.unmapped.length) content+=`<details class="rp-note"><summary>${data.unmapped.length} categories with unmapped activity</summary><p>${esc(data.unmapped.join(' · '))}</p></details>`
    } else {
      content+=`<p class="muted rp-note">${tab==='Schedule C'?'Business':'Rental'} register activity includes unmapped categories for review. Only mapped totals enter TXF. ${tab==='Schedule E'?'Use a tag matching a property name to group rental entries.':''}</p>`
    }
  }
  const warning=data.foreign?`<p class="muted">Excluded ${data.foreign} non-USD accounts. Review foreign amounts separately.</p>`:''
  return {body:`<h2>${tab} · ${year}</h2><p class="muted">US tax worksheet · Verify amounts against your tax forms before filing.</p>${warning}${content}`,output}
}

export function taxes({state,view,on,commit,render}) {
  const choices=['Tax summary','Schedule C','Schedule D','Schedule E']
  const tab=choices.includes(view.taxTab)?view.taxTab:choices[0]
  const year=view.taxYear || today().slice(0,4)
  const data=taxData(state,year)
  const {body,output}=taxBody(data,tab)
  on('rp-tax',value=>{view.taxTab=value; render()})
  on('rp-tax-year',()=>modal('Tax year',field('Year','year',year,'number','min="1900" max="9998" required step="1"'),f=>{
    view.taxYear=String(Number(f.year));close();render()
  },'Apply'))
  on('rp-tax-map',()=>taxMappings(state,commit))
  on('rp-txf',()=>taxExport(data))
  on('rp-tax-csv',()=>download(`Finch-${tab}-${year}.csv`,csv(output)))
  on('rp-tax-excel',()=>{
    const formats=tab==='Schedule D' ? ['', '', '', '', '', 'money', 'money', 'money'] : ['', '', '', '', '', 'money']
    download(`Finch-${tab}-${year}.xlsx`,xlsx(output,{name:tab,headerRow:2,formats}))
  })
  on('rp-tax-print',()=>print('Finch tax worksheet',`<section class="rp-output">${body}</section>`))
  return `<div class="rp-page">
    <div class="row between rp-toolbar">${tabs('rp-tax',choices,tab)}
      <div class="row">${btn('rp-tax-year',year,'','btn','calendar')}${btn('rp-tax-map','Map categories')}${btn('rp-txf','Export TXF','','btn primary')}</div>
    </div>
    <section class="panel rp-output"><div class="row rp-exports">${btn('rp-tax-excel','Excel','','btn small')}${btn('rp-tax-csv','CSV','','btn small')}${btn('rp-tax-print','Print / PDF','','btn small')}</div>${body}</section>
  </div>`
}

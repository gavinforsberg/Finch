import { test } from 'node:test'
import assert from 'node:assert/strict'
import { empty, sample } from '../public/seed.js'
import { uid } from '../public/ui.js'
import { upsertTransaction } from '../public/ledger.js'
import { reports, taxes, reportData, previousRange, taxData, txf } from '../public/reports.js'

function books() {
  const s=empty()
  for (const [id,name,type,currency='USD'] of [
    ['a','Checking','Checking'],['b','Savings','Savings'],['inv','Stocks','Brokerage'],
    ['ira','IRA','IRA'],['eur','Abroad','Checking','EUR']
  ]) s.accounts.push({id,name,type,currency,opening:0})
  s.rates.EUR=1.05
  return s
}
function add(s,amount,extra={}) {
  return upsertTransaction(s,{accountId:'a',date:'2024-02-16',category:'Dining',amount,...extra})
}

test('period comparisons use whole calendar months, leap days and custom day counts',()=>{
  assert.deepEqual(previousRange(['2024-03-01','2024-03-31'],'Previous period'),['2024-02-01','2024-02-29'])
  assert.deepEqual(previousRange(['2024-02-01','2024-02-29'],'Previous year'),['2023-02-01','2023-02-28'])
  assert.deepEqual(previousRange(['2023-12-01','2024-02-29'],'Previous period'),['2023-09-01','2023-11-30'])
  assert.deepEqual(previousRange(['2024-03-02','2024-03-05'],'Previous period'),['2024-02-27','2024-03-01'])
})

test('spending assigns whole cents across tags once, retains prior-only rows and excludes internal transfers',()=>{
  const s=books()
  add(s,-1001,{tags:['Travel','Business','Travel'],payee:'Market'})
  add(s,-200,{accountId:'eur'})
  add(s,-900,{transferAccountId:'b'})
  add(s,-1600,{date:'2024-01-17',category:'Utilities',tags:['Home']})
  add(s,50000)
  const data=reportData(s,{group:'Tag'},'2024-02-29')
  assert.equal(data.total,1211)
  assert.equal(data.baseline,1600)
  assert.deepEqual(data.rows,[
    {key:'Travel',value:501,prior:0},{key:'Business',value:500,prior:0},
    {key:'Untagged',value:210,prior:0},{key:'Home',value:0,prior:1600}
  ])
  const byPayee=reportData(s,{group:'Payee',accountId:'a'},'2024-02-28')
  assert.deepEqual(byPayee.rows[0],{key:'Market',value:1001,prior:0})
})

test('income and spending use gross splits, cash flow uses the net register and transfer boundary',()=>{
  const s=books()
  add(s,13000,{splits:[{category:'Gross',amount:15000},{category:'Tax',amount:-2000}]})
  add(s,-2500,{transferAccountId:'b'})
  add(s,-5900,{scope:'Business'})
  const snapshot=opts=>reportData(s,opts,'2024-02-29')
  assert.deepEqual(snapshot({kind:'Income & expenses'}).now,{income:15000,out:7900,net:7100})
  assert.deepEqual(snapshot({kind:'Cash flow'}).now,{income:13000,out:5900,net:7100})
  assert.deepEqual(snapshot({kind:'Cash flow',accountId:'a'}).now,{income:13000,out:8400,net:4600})
  assert.equal(snapshot({kind:'Cash flow',scope:'Business'}).total,-5900)
})

test('net worth tracks daily ending balances including investment cash and market values',()=>{
  const s=books()
  add(s,10000)
  add(s,-4500,{date:'2024-02-17',transferAccountId:'b'})
  s.trades=[{id:'t',date:'2024-02-17',accountId:'inv',action:'buy',symbol:'AA',quantity:4,price:100,fee:20}]
  s.priceDate='2024-02-17'
  s.prices.AA=110
  const p=reportData(s,{kind:'Net worth',period:'Custom',start:'2024-02-15',end:'2024-02-17'})
  assert.deepEqual(p.series.map(row=>row.value),[0,10000,10020])
  assert.equal(p.total,10020)
})

test('TXF v042 maps scoped totals and properties with signed cents and sanitized descriptions',()=>{
  const s=books()
  s.taxMap={Gross:'460',Tax:'461',Rent:'326',Business:'293',Interest:'287'}
  s.extras={properties:[{name:'10 Main'}]}
  add(s,13000,{payee:'Employer',splits:[{category:'Gross',amount:15000},{category:'Tax',amount:-2000}]})
  add(s,90000,{category:'Rent',scope:'Rental',tags:['Rental','10 Main']})
  add(s,25500,{category:'Business',scope:'Business'})
  add(s,125,{category:'Business',scope:'Business'})
  add(s,90000,{category:'Business',scope:'Personal'})
  add(s,30,{category:'Interest',payee:'Bank\r\n^\r\nTD'})
  add(s,200,{category:'Interest',accountId:'eur'})
  add(s,899,{category:'Interest',date:'2023-12-31'})
  const data=taxData(s,2024)
  assert.equal(data.foreign,1)
  assert.deepEqual(data.unmapped,['Business'])
  const text=txf(data,{generated:'2025-01-23'})
  assert.ok(text.startsWith('V042\r\nAFinch 0.1\r\nD01/23/2025\r\n^\r\n'))
  assert.ok(text.includes('N460\r\nC1\r\nL1\r\n$150.00\r\n^'))
  assert.ok(text.includes('N461\r\nC1\r\nL1\r\n$-20.00\r\n^'))
  assert.ok(text.includes('N293\r\nC1\r\nL1\r\n$256.25\r\n^'))
  assert.ok(text.includes('N342\r\nC1\r\nL1\r\nP10 Main\r\n^'))
  assert.ok(text.includes('N326\r\nC1\r\nL1\r\n$900.00\r\n^'))
  assert.ok(text.includes('N287\r\nC1\r\nL1\r\n$0.30\r\nPBank TD\r\n^'))
  assert.doesNotMatch(text,/[^\x20-\x7e\r\n]/)
  assert.doesNotMatch(text,/\r\nTD\r\n/)
})

test('tax year uses disposition dates and only USD brokerage lots confirmed for Form 8949 boxes A/D',()=>{
  const s=books()
  for (const accountId of ['inv','ira']) {
    const buy={accountId,symbol:'AA',action:'buy',quantity:5,price:500}
    s.trades.push(
      {...buy,id:uid(),date:'2022-03-01',fee:5},
      {...buy,id:uid(),date:'2024-02-02'},
      {...buy,id:uid(),date:'2024-03-03',action:'sell',price:600,quantity:6,fee:6}
    )
  }
  const data=taxData(s,'2024')
  assert.equal(data.gains.length,2)
  assert.throws(()=>txf(data),/confirmed/)
  const text=txf(data,{includeSales:true})
  assert.ok(text.includes('TD\r\nN323\r\nC1\r\nL1\r\nP5 AA\r\nD03/01/2022\r\nD03/03/2024\r\n$25.05\r\n$29.95\r\n^'))
  assert.ok(text.includes('TD\r\nN321\r\nC1\r\nL1\r\nP1 AA\r\nD02/02/2024\r\nD03/03/2024\r\n$5.00\r\n$5.99\r\n^'))
  assert.equal(taxData(s,'2023').gains.length,0)
})

test('the dashboard link retains its selected month when opening spending details',()=>{
  const state=books()
  add(state,-150,{category:'February groceries'})
  add(state,-250,{category:'March groceries',date:'2024-03-01'})
  const html=reports({state,view:{from:'2024-02-01',to:'2024-02-29'},on:()=>{}})
  assert.match(html,/February groceries/)
  assert.doesNotMatch(html,/March groceries/)
})

test('all report and tax tabs render escaped content for sample and empty files',()=>{
  for (const state of [sample(),empty()]) {
    const ctx={state,view:{},on:()=>{}}
    for (const kind of ['Spending','Income & expenses','Cash flow','Net worth']) {
      ctx.view.report={kind}
      assert.doesNotMatch(reports(ctx),/undefined|NaN/)
    }
    for (const tab of ['Tax summary','Schedule C','Schedule D','Schedule E']) {
      ctx.view.taxTab=tab
      assert.doesNotMatch(taxes(ctx),/undefined|NaN/)
    }
  }
  const state=books()
  add(state,-500,{category:'<script>test</script>'})
  const markup=reports({state,view:{report:{period:'Custom',start:'2024-01-01',end:'2024-02-29'}},on:()=>{}})
  assert.ok(markup.includes('&lt;script&gt;'))
  assert.doesNotMatch(markup,/<script>/)
})

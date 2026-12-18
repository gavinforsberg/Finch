import {uid,today,shift,month,groupFor,account} from './ui.js'
import {upsertTransaction} from './ledger.js'
export function empty(){
  return {version:1,accounts:[],transactions:[],trades:[],prices:{},rates:{USD:1},bills:[],budgets:[],goals:[],rules:[],reports:[],taxMap:{},
    categories:['Auto & transport','Business expenses','Business income','Dining','Entertainment','Gifts','Groceries','Health','Home','Housing','Insurance','Interest','Other','Paycheck','Rental income','Shopping','Taxes','Travel','Utilities','Utilities:Electric','Utilities:Internet'],
    alerts:{low:10000,large:100000}}
}
export function sample(){
  const s=empty(),day=today()
  const add=(id,name,type,opening,extra={})=>s.accounts.push({id,name,type,opening,currency:'USD',scope:'Personal',group:groupFor(type),...extra})
  add('checking','Chase Checking','Checking',550325)
  add('saving','High-Yield Savings','Savings',2343067)
  add('cash','Cash','Cash',16000)
  add('visa','Chase Sapphire','Credit card',-68521)
  add('amex','Amex Gold','Credit card',-21495)
  add('broker','Fidelity Brokerage','Brokerage',3560020)
  add('ira','Roth IRA','IRA',2645310)
  add('home','Primary Home','Home',32800000)
  add('loan','Home Mortgage','Mortgage',-28234500,{months:360,apr:5.5})
  const tx=(date,payee,amount,category,accountId='checking',extra={})=>upsertTransaction(s,{accountId,date,payee,amount,category,status:date<month(day)?'R':'C',tags:[],...extra})
  for(let i=-13;i<0;i++){
    const m=(d)=>month(day,i,d)
    const r=Math.round(20000*Math.sin(i*17))
    tx(m(1),'Home loan payment',-181450,'Housing')
    tx(m(2),'Whole Foods Market',-17305-r%3800,'Groceries','visa')
    tx(m(4),'ComEd',-14124+r%1688,'Utilities:Electric')
    tx(m(6),'Bluebird Studio',295300,'Paycheck')
    tx(m(7),'Costco',-27809+r%7200,'Shopping','amex')
    tx(m(9),'Lakeview Dental',-14900,'Health')
    tx(m(11),'Shell',-5210,'Auto & transport','visa')
    tx(m(12),'United Airlines',-49100-r,'Travel')
    tx(m(14),'City Market',-10952,'Groceries','visa')
    tx(m(16),'AT&T',-8640,'Utilities')
    tx(m(17),'Sweetgreen',-2166,'Dining','amex')
    tx(m(18),'State Farm',-12984,'Insurance')
    tx(m(20),'Bluebird Studio',288900+r,'Paycheck')
    tx(m(21),'Apartment furnishings',-19500-r%12000,'Home')
    tx(m(23),'Target',-8611,'Shopping','visa')
    tx(m(24),'Commuter pass',-12000,'Auto & transport')
    tx(m(25),'Capital One',-39902,'Transfer','checking',{transferAccountId:'visa'})
    tx(m(26),'American Express',-28500,'Transfer','checking',{transferAccountId:'amex'})
    tx(m(27),'Savings transfer',-100000,'Transfer','checking',{transferAccountId:'saving'})
    tx(m(28),'Savings interest',11204,'Interest','saving')
    if(i%3===0)tx(m(22),'County treasurer',-150000,'Taxes')
  }
  const recent=(n,...args)=>tx([month(day),shift(day,-n)].sort().pop(),...args)
  recent(16,'Home loan payment',-181450,'Housing')
  recent(15,'Whole Foods Market',-21812,'Groceries','visa')
  recent(14,'Costco',-22008,'Groceries','amex')
  recent(13,'Bluebird Studio',295300,'Paycheck')
  recent(12,'State Farm',-12984,'Insurance')
  recent(11,'Commuter pass',-12000,'Auto & transport')
  recent(10,'ComEd',-13607,'Utilities:Electric')
  recent(9,'Target',-13411,'Shopping','visa')
  recent(8,'T-Mobile',-8640,'Utilities')
  recent(7,'IKEA',-23550,'Shopping','amex')
  recent(6,'Corner Bakery',-3821,'Dining','visa')
  recent(4,'Shell',-5847,'Auto & transport','visa')
  recent(3,'Netflix',-1799,'Entertainment')
  recent(2,'Bluebird Studio',295300,'Paycheck')
  recent(1,'Amazon',-6479,'Shopping','visa')
  recent(0,'Whole Foods Market',-12856,'Groceries','visa',{status:''})
  s.trades=[['broker','VTI',95,23210],['broker','AAPL',48,18645],['ira','VOO',50,47615]].map(([accountId,symbol,quantity,price])=>({id:uid(),accountId,date:month(day,-13,1),symbol,quantity,price,action:'buy',fee:0}))
  s.prices={VTI:24652,AAPL:19320,VOO:48345}
  s.bills=[['Spotify','Entertainment',-1199,1],['ComEd','Utilities:Electric',-12845,3],['AT&T Internet','Utilities:Internet',-7999,5],['Bluebird Studio','Paycheck',295300,7],['State Farm','Insurance',-12984,10],['Home loan payment','Housing',-181450,14]]
    .map(([payee,category,amount,n])=>({id:uid(),accountId:'checking',payee,category,amount,date:shift(day,n),freq:amount>0?'Biweekly':'Monthly'}))
  s.budgets=[['Housing',190000],['Groceries',70000],['Shopping',55000],['Auto & transport',30000],['Dining',25000],['Entertainment',10000]].map(([category,amount])=>({id:uid(),category,amount,rollover:false,start:month(day).slice(0,7)}))
  s.sample=true
  return s
}

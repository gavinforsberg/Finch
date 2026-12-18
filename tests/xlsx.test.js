import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32 } from 'node:zlib'
import { xlsx } from '../public/xlsx.js'
import { empty } from '../public/seed.js'
import { reports, taxes } from '../public/reports.js'

// Read the central directory and verify each local header and checksum independently.
async function unpack(file) {
  assert.equal(file.type,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  const data=Buffer.from(await file.arrayBuffer())
  const end=data.length-22
  assert.equal(data.readUInt32LE(end),0x06054b50)
  const count=data.readUInt16LE(end+10)
  let pos=data.readUInt32LE(end+16)
  assert.equal(pos+data.readUInt32LE(end+12),end)
  const entries={}
  for(let i=0;i<count;i++) {
    assert.equal(data.readUInt32LE(pos),0x02014b50)
    const offset=data.readUInt32LE(pos+42)
    assert.equal(data.readUInt32LE(offset),0x04034b50)
    assert.equal(data.readUInt16LE(offset+8),0)
    const size=data.readUInt32LE(pos+24)
    assert.equal(size,data.readUInt32LE(offset+18))
    const n=data.readUInt16LE(pos+28)
    const path=data.toString('utf8',pos+46,pos+46+n)
    assert.equal(path,data.toString('utf8',offset+30,offset+30+n))
    const bytes=data.subarray(offset+30+n,offset+30+n+size)
    assert.equal(crc32(bytes),data.readUInt32LE(pos+16))
    entries[path]=bytes.toString()
    pos+=46+n
  }
  assert.equal(pos,end)
  return entries
}

test('Excel workbook keeps numbers, percentages, Boolean flags and labels distinct',async()=>{
  const parts=await unpack(xlsx([
    ['Expense detail'],['Payee','Amount','Share','Cleared','Check no.'],
    ['Merchant',-25.5,0.125,true,'00017']
  ],{name:'Income & expenses',headerRow:2,formats:['','money','percent']}))
  assert.equal(Object.keys(parts).length,6)
  assert.match(parts['[Content_Types].xml'],/spreadsheetml.sheet.main\+xml/)
  assert.match(parts['_rels/.rels'],/Target="xl\/workbook.xml"/)
  assert.match(parts['xl/_rels/workbook.xml.rels'],/Target="worksheets\/sheet1.xml"/)
  assert.match(parts['xl/workbook.xml'],/name="Income &amp; expenses"/)
  assert.match(parts['xl/styles.xml'],/numFmtId="164"/)
  const sheet=parts['xl/worksheets/sheet1.xml']
  assert.ok(sheet.includes('<c r="B3" s="2" t="n"><v>-25.5</v></c>'))
  assert.ok(sheet.includes('<c r="C3" s="3" t="n"><v>0.125</v></c>'))
  assert.ok(sheet.includes('<c r="D3" s="0" t="b"><v>1</v></c>'))
  assert.ok(sheet.includes('>00017</t>'))
  assert.ok(sheet.includes('ref="A2:E3"'))
  assert.ok(sheet.includes('ySplit="2"'))
})

test('labels are escaped inline strings, including formula-like and XML-looking bank data',async()=>{
  const parts=await unpack(xlsx([
    ['Memo'],['=2+1'],['  A & <B> 🎉  '],['</t><f>1+1</f>'],['x\u0001x'],['_x0041_']
  ],{name:'A:B*?C/[]'}))
  const sheet=parts['xl/worksheets/sheet1.xml']
  assert.doesNotMatch(sheet,/<f>|\u0001/)
  assert.ok(sheet.includes('>=2+1</t>'))
  assert.ok(sheet.includes('>  A &amp; &lt;B&gt; 🎉  </t>'))
  assert.ok(sheet.includes('_x005F_x0041_'))
  assert.match(parts['xl/workbook.xml'],/name="A B  C"/)
})

test('Excel writer validates limits and supports columns after Z',async()=>{
  assert.throws(()=>xlsx([]),/header/)
  assert.throws(()=>xlsx([['Value'],[NaN]]),/A2/)
  assert.throws(()=>xlsx([['Memo'],['x'.repeat(32768)]]),/cell limit/)
  const parts=await unpack(xlsx([Array(28).fill('column')]))
  assert.ok(parts['xl/worksheets/sheet1.xml'].includes('r="AB1"'))
})

test('reports and taxes both register Excel download actions',()=>{
  for (const [page,action] of [[reports,'rp-excel'],[taxes,'rp-tax-excel']]) {
    const handlers=new Map()
    const markup=page({state:empty(),view:{},on:(key,fn)=>handlers.set(key,fn)})
    assert.ok(markup.includes(`data-act="${action}"`))
    assert.equal(typeof handlers.get(action),'function')
  }
})

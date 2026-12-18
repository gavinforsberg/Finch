const test = require('node:test')
const assert = require('node:assert/strict')
const banks = require('../banks.cjs')

test('only SimpleFIN Bridge HTTPS setup tokens are accepted',async t=>{
  const outbound=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected network call')})
  for(const url of ['http://bridge.simplefin.org/simplefin/claim/x','https://other.example/simplefin/claim/test','https://bridge.simplefin.org/unrelated','https://user:test@bridge.simplefin.org/simplefin/claim/x']){
    await assert.rejects(()=>banks.claim(Buffer.from(url).toString('base64')))
  }
  assert.equal(outbound.mock.callCount(),0)
})
test('claims one-time access and only sends the credentials via Basic auth to the Bridge',async t=>{
  const url='https://bridge.simplefin.org/simplefin/claim/setup'
  let requests=0
  t.mock.method(globalThis,'fetch',async(input,options)=>{
    assert.equal(options.redirect,'error')
    if(++requests===1){
      assert.equal(input.href,url)
      assert.equal(options.method,'POST')
      return new Response('https://demo:test@bridge.simplefin.org/simplefin')
    }
    assert.equal(input.origin,'https://bridge.simplefin.org')
    assert.equal(input.pathname,'/simplefin/accounts')
    assert.equal(input.username,'')
    assert.equal(input.password,'')
    assert.ok(input.searchParams.has('start-date'))
    assert.equal(options.headers.Authorization,'Basic '+Buffer.from('demo:test').toString('base64'))
    return Response.json({accounts:[]})
  })
  const token=await banks.claim(Buffer.from(url).toString('base64'))
  assert.deepEqual(await banks.pull(token),{accounts:[]})
  assert.equal(requests,2)
})
test('converts exchange quotes to the USD value of one foreign unit',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({base:'USD',rates:{GBP:0.8,MXN:20,XXX:0}}))
  assert.deepEqual(await banks.rates(),{GBP:1.25,MXN:0.05})
})

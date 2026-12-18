'use strict'
const { _electron:electron,chromium }=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http')
const cache=path.resolve('.cache')
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'finch-smoke-'))
const env={...process.env,FINCH_TEST_PROFILE:profile}
delete env.ELECTRON_RUN_AS_NODE
const executablePath=env.FINCH_RUNTIME||require('electron')
fs.mkdirSync(cache,{recursive:true})
const errors=[]
async function run(page,mobile=false){
  page.setDefaultTimeout(6000)
  page.on('pageerror',err=>errors.push(String(err)))
  const finder=(act,id)=>page.locator('[data-act="'+act+'"]'+(id!==undefined?'[data-id="'+id+'"]':'')+':visible').first()
  const click=(act,id)=>finder(act,id).click()
  const field=name=>page.locator('#modal [name="'+name+'"]').first()
  const fill=(name,value)=>field(name).fill(value)
  const submit=async()=>{await page.locator('#modal button[type=submit]').click();await page.locator('#modal').waitFor({state:'hidden'})}
  const shot=name=>page.screenshot({path:path.join(cache,name+'.png')})
  await page.locator('.dash').waitFor()
  await shot(mobile?'phone':'home')
  if(!mobile){
    for(const name of ['Transactions','Bills & Income','Budgets','Investing','Reports','Planning','Taxes','Business','Records']){
      if(!await finder('go',name).isVisible())await page.locator('.more summary').click()
      await click('go',name)
      const title=await page.locator('main h1').innerText()
      console.log('Opened',title)
      assert.equal(title,({Records:'Emergency records',Business:'Business & rental'})[name]||name)
      assert.ok((await page.locator('main').innerText()).length>50)
      await shot(name.split(' ')[0])
      if(name==='Investing'){
        await click('trade','')
        await fill('symbol','TEST')
        await fill('quantity','5')
        await fill('price','12.34')
        await submit()
        assert.match(await page.locator('main').innerText(),/TEST/)
      }
      if(name==='Bills & Income'){
        await click('remindersTab','Calendar')
        await shot('Calendar')
        await click('remindersTab','Upcoming')
      }
    }
    await click('go','Home')
  }
  if(!await finder('files').isVisible())await click('menu')
  await click('files')
  await page.locator('#modal [data-act=newFile][data-id=""]').click()
  const pw='synthetic-test-password'
  await fill('name','Protected file')
  await fill('password',pw);await fill('confirm',pw);await submit()
  await page.getByText('Set up your accounts').waitFor()
  await page.locator('main [data-act=editAccount]').first().click()
  await fill('name','My cash')
  await fill('opening','178.20')
  await submit()
  await click('settings');await click('lock')
  await click('files')
  await click('open','Protected file')
  await fill('password',pw)
  await submit()
  assert.equal(await page.locator('.bigmoney').innerText(),'$178.20')
  if(!mobile){
    await click('settings');await click('sync')
    await click('pickFolder','create')
    await fill('password',pw);await fill('confirm',pw);await submit()
    assert.ok(fs.readFileSync(path.join(profile,'workflow.finchsync')).subarray(0,10).toString()==='FINCHSYNC1')
    await click('settings');await click('sync');await fill('password',pw);await submit()
    console.log('Shared-file sync round trip passed')
  }
  console.log(mobile?'Browser IndexedDB':'Desktop SQLite','password file round trip passed')
  assert.deepEqual(errors,[])
}
async function main(){
  let app,browser,server,page
  try{
    app=await electron.launch({executablePath,args:['.'],env})
    page=await app.firstWindow()
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile)
    await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({filePath:file})},path.join(profile,'workflow.finchsync'))
    await run(page)
    await app.close();app=null
    const mime={js:'text/javascript',html:'text/html',css:'text/css',svg:'image/svg+xml',png:'image/png',webmanifest:'application/manifest+json'}
    server=http.createServer((req,res)=>{
      const file=path.basename(req.url)||'index.html'
      if(!fs.existsSync('public/'+file)||!mime[file.split('.').at(-1)]){res.writeHead(404);return res.end()}
      res.writeHead(200,{'Content-Type':mime[file.split('.').at(-1)]})
      res.end(fs.readFileSync('public/'+file))
    })
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const edge=process.env.FINCH_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
    browser=await chromium.launch({executablePath:edge})
    page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
    await page.goto('http://127.0.0.1:'+server.address().port+'/')
    await run(page,true)
    await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true))
    await page.context().setOffline(true)
    await page.reload()
    await page.locator('dialog[open] [data-act=open]').first().waitFor()
    console.log('Web app reloaded offline.')
  }catch(e){
    console.log(errors)
    if(page&&!page.isClosed()){
      await page.screenshot({path:path.join(cache,'workflow-failure.png')}).catch(()=>{})
      console.log(await page.locator('#modal .error,#toast').allTextContents().catch(()=>[]))
    }
    throw e
  }finally{
    await app?.close()
    await browser?.close()
    server?.close()
    if(path.dirname(profile)===path.resolve(os.tmpdir())&&/^finch-smoke-[a-z0-9]{6}$/i.test(path.basename(profile)))fs.rmSync(profile,{recursive:true,force:true,maxRetries:4})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})

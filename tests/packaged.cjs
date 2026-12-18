'use strict'
// Verify the Windows runtime extracted from the release installer without
// running installation or changing a real user's data or Start menu.
const {_electron:electron}=require('playwright')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),os=require('node:os')
const executablePath=path.resolve(process.argv[2]||'.cache/Finch/Finch.exe')
const temp=fs.mkdtempSync(path.resolve(os.tmpdir(),'finch-build-'))
const env={...process.env,LOCALAPPDATA:temp,APPDATA:temp}
delete env.ELECTRON_RUN_AS_NODE
async function testBuild(){
  const app=await electron.launch({executablePath,args:[],env})
  try{
    const page=await app.firstWindow()
    const info=await app.evaluate(({app})=>({packaged:app.isPackaged,path:app.getPath('userData'),version:app.getVersion()}))
    assert.equal(info.packaged,true)
    assert.equal(info.version,require('../package.json').version)
    assert.equal(info.path,path.join(temp,'app.finch.finance'))
    await page.locator('.netpanel').waitFor({timeout:10000})
    assert.ok(fs.existsSync(path.join(info.path,'Files','Sample file.finch')))
    await page.locator('nav [data-id="Transactions"]').click()
    await page.locator('.register tbody tr').first().waitFor()
    console.log('Packaged Windows app',info.version,'opened sample, wrote SQLite and loaded register.')
  }finally{
    await app.close()
    if(path.dirname(temp)===path.resolve(os.tmpdir())&&/^finch-build-[a-z0-9]{6}$/i.test(path.basename(temp)))fs.rmSync(temp,{recursive:true,force:true,maxRetries:4})
  }
}
testBuild().catch(error=>{console.error(error);process.exitCode=1})

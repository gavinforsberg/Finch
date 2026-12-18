'use strict'
const fs = require('node:fs')
const path = require('node:path')
const allowed = ['package.json','preload.cjs','main.cjs','storage.cjs','banks.cjs','folder-sync.cjs',
  ...'index.html style.css extras.css reports.css planner.css import-ui.js folder-sync.js xlsx.js mark.svg icon.png app.js ui.js dashboard.js extras.js ledger.js reports.js planner.js importers.js sync.js sw.js app.webmanifest seed.js register.js'.split(' ').map(x=>'public/'+x)]
function stage(dir) {
  fs.mkdirSync(path.join(dir,'public'), {recursive:true})
  for (const entry of fs.readdirSync(dir,{recursive:true,withFileTypes:true})) {
    const rel=path.relative(dir,path.join(entry.parentPath,entry.name)).replaceAll('\\','/')
    if ((entry.isDirectory() && rel==='public') || (entry.isFile() && allowed.includes(rel))) continue
    throw Error('Unexpected file in '+dir+': '+rel+'. Use a clean build directory.')
  }
  for(const file of allowed) fs.copyFileSync(file,path.join(dir,file))
}
fs.mkdirSync('dist',{recursive:true})
stage('.cache/app')
if(fs.existsSync('.cache/Finch/resources')) stage('.cache/Finch/resources/app')


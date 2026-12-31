'use strict'
const {app,BrowserWindow,ipcMain,Menu,dialog,shell,safeStorage,session}=require('electron')
const path=require('node:path'), fs=require('node:fs')
const {pathToFileURL}=require('node:url')
const {Vault}=require('./storage.cjs')
const banks=require('./banks.cjs')
const folder=path.join(process.platform==='win32'?process.env.LOCALAPPDATA:app.getPath('appData'),'app.finch.finance')
if(!app.isPackaged && process.env.FINCH_TEST_PROFILE) app.setPath('userData',path.resolve(process.env.FINCH_TEST_PROFILE))
else { fs.mkdirSync(folder,{recursive:true,mode:0o700}); app.setPath('userData',folder) }
if(!app.requestSingleInstanceLock()) app.quit()
else {
let win
app.on('second-instance',()=>{if(win){win.restore();win.focus()}})
app.whenReady().then(()=>{
  const root=app.getPath('userData')
  const storage=new Vault(path.join(root,'Files'))
  const home=pathToFileURL(path.join(__dirname,'public','index.html')).href
  const bankFile=()=>{
    if(!storage.name) throw Error('Open a file first.')
    return path.join(root,'bank-'+Buffer.from(storage.name).toString('hex')+'.dat')
  }
  const handlers={
    ...require('./folder-sync.cjs').syncHandlers({storage,root,dialog,win:()=>win}),
    showFolder:()=>shell.openPath(path.join(root,'Files')),
    async print(){win.webContents.print({printBackground:true})},
    async exportFile(){
      const {filePath}=await dialog.showSaveDialog(win,{defaultPath:storage.name+'.finch',filters:[{name:'Finch file',extensions:['finch']}]})
      if(filePath){storage.exportTo(filePath);return true}
    },
    async importFile(name,password){
      const {filePaths}=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Finch file',extensions:['finch']}]})
      if(filePaths[0])return storage.importFrom(filePaths[0],name,password)
    },
    async saveAttachment(filename,data){
      if(!/\.(pdf|png|jpe?g|webp|txt|csv|txf)$/i.test(filename)) throw Error('Unsupported file type.')
      const {filePath}=await dialog.showSaveDialog(win,{defaultPath:path.basename(filename)})
      if(filePath) fs.writeFileSync(filePath,Buffer.from(data,'base64'))
    },
    fetchRates:banks.rates,
    connected:()=>fs.existsSync(bankFile()),
    async linkBank(token){
      if(!storage.locked || !safeStorage.isEncryptionAvailable()) throw Error('Bank connections require a password-protected file and OS encryption.')
      const file=bankFile()
      if(fs.existsSync(file)) throw Error('Disconnect your current link before reconnecting.')
      const access=await banks.claim(token)
      fs.writeFileSync(file,safeStorage.encryptString(access),{flag:'wx',mode:0o600})
    },
    getBank:()=>banks.pull(safeStorage.decryptString(fs.readFileSync(bankFile()))),
    disconnect:()=>fs.rmSync(bankFile(),{force:true})
  }
  for(const key of ['list','open','create','save','lock','backups','backup','restore'])handlers[key]=(...args)=>storage[key](...args)
  for(const [name,fn] of Object.entries(handlers)) ipcMain.handle('finch:'+name,(event,...args)=>{
    if(event.sender!==win.webContents||event.senderFrame?.url!==home)throw Error('Unknown caller')
    return fn(...args)
  })
  session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform==='darwin'?[{role:'appMenu'}]:[]),
    {label:'File',submenu:[{label:'Show data folder',click:handlers.showFolder},{role:'close'}]},
    {role:'editMenu'},{label:'View',submenu:[{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'}]},
    {role:'windowMenu'}, ...(process.platform === 'win32' ? [{label:'Help', submenu:[{label:'Check for Updates',click:checkForUpdates}]}] : [])
  ]))
  win=new BrowserWindow({width:1430,height:940,minWidth:880,minHeight:620,show:false,autoHideMenuBar:process.platform !== 'win32',
    backgroundColor:'#f5f7fa',icon:path.join(__dirname,'public/icon.png'),webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'preload.cjs')}})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',event=>event.preventDefault())
  win.once('ready-to-show',()=>win.show())
  win.on('closed',()=>{win=null;storage.lock();app.quit()})
  win.loadURL(home)
})
}

function checkForUpdates() {
  const updater = path.join(path.dirname(process.execPath), 'Finch.Update.exe');
  const child = require('node:child_process').spawn(updater, [String(process.pid)], {
    detached: true, stdio: 'ignore'
  });
  child.once('error', () => dialog.showErrorBox('Check for Updates', 'Use the packaged Windows release to check for updates.'));
  child.unref();
}

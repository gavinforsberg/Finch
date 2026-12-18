'use strict'
const {contextBridge,ipcRenderer}=require('electron')
const calls=['pickSync','syncInfo','readSync','writeSync','unlinkSync','list','open','create','save','lock','backups','backup','restore','exportFile','importFile','saveAttachment','fetchRates','linkBank','getBank','disconnect','connected','showFolder','print']
contextBridge.exposeInMainWorld('finch',Object.fromEntries(calls.map(key=>[key,(...args)=>ipcRenderer.invoke('finch:'+key,...args)])))

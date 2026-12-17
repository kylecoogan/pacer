const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('setup',{request:(method,value)=>ipcRenderer.invoke('pacer-setup',method,value)});

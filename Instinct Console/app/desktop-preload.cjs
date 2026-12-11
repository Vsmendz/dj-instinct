const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('consoleDJ',{
  send:msg=>ipcRenderer.send('desk',msg),
  on:(key,fn)=>{if(['loaded','state','fault','library-error','view','choose-track','prepare','queue-started','legacy-queue','search-results'].includes(key)) ipcRenderer.on(key,(_,data)=>fn(data));}
});

const {contextBridge,ipcRenderer}=require('electron');
if (location.origin==='https://music.youtube.com') contextBridge.exposeInMainWorld('getSponsorSegments',id=>ipcRenderer.invoke('instinct:sponsor-segments',id));
if (location.origin==='https://music.youtube.com') contextBridge.exposeInMainWorld('consolePlayer',{
  report:s=>ipcRenderer.send('telemetry',s),
  listen:fn=>ipcRenderer.on('control',(_,v)=>fn(v))
});

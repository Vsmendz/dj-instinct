const {contextBridge,ipcRenderer}=require('electron');
if (location.origin==='https://music.youtube.com') contextBridge.exposeInMainWorld('consoleLibrary',{load:s=>ipcRenderer.send('library-track',s)});
if (location.origin==='https://music.youtube.com') contextBridge.exposeInMainWorld('getSponsorSegments',id=>ipcRenderer.invoke('instinct:sponsor-segments',id));

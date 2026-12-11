const {contextBridge,ipcRenderer}=require('electron');
if(location.origin==='https://music.youtube.com' && ipcRenderer.sendSync('instinct:adblock-enabled')){
  contextBridge.executeInMainWorld({func:()=>{
    function clean(response){
      if(!response || typeof response!=='object')return response;
      for(const player of [response,response.playerResponse,response.ytInitialPlayerResponse]){
        if(!player)continue;
        delete player.adPlacements;
        delete player.playerAds;
        delete player.adSlots;
      }
      return response;
    }
    const parse=JSON.parse;
    JSON.parse=function(...args){return clean(Reflect.apply(parse,this,args));};
    const json=Response.prototype.json;
    Response.prototype.json=function(...args){return Reflect.apply(json,this,args).then(clean);};
    for(const key of ['ytInitialPlayerResponse']){
      let value=clean(window[key]);
      if(Object.getOwnPropertyDescriptor(window,key)?.configurable===false)continue;
      Object.defineProperty(window,key,{configurable:true,get:()=>value,set:v=>{value=clean(v);}});
    }
  }});
}

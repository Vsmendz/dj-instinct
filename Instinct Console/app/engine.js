function startPlayer(VinylHistory, initial) {
  const bridge=window.consolePlayer;
  const api=()=>document.querySelector('#movie_player');
  const video=()=>document.querySelector('video');
  const seed=new URL(location.href).searchParams.get('v');
  let wanted=false, auto=initial.auto, gain=initial.gain, bands=initial.bands;
  let ctx, output, analyser, filters, vinyl, turn, media, building, problem='';
  let lastId=seed, lastTitle='', restoring=false, stalledNext, transitioning=false, holdId=initial.hold?seed:'', started=performance.now();
  const report=state=>bridge.report({...state,generation:initial.generation});
  const sources=new WeakMap();
  let cueing=false, queued=false, startPending=false, advancing=false;
  function advanceQueue() {
    if (advancing) return;
    advancing=true;
    wanted=false;
    clearTimeout(stalledNext);
    video()?.pause();
    report({queueEnd:true});
  }
  window.instinctCue=async target=>{
    const app=document.querySelector('ytmusic-app');
    if(!app?.navigate || !api() || !/^[\w-]{11}$/.test(target.id))return false;
    initial.generation=target.generation;
    advancing=false;startPending=false;queued=false;cueing=true;wanted=false;transitioning=false;restoring=false;holdId='';
    clearTimeout(stalledNext);video()?.pause();
    gain=target.gain;auto=target.auto;bands=target.bands;mix();
    if(api().getVideoData?.().video_id===target.id)api().seekTo?.(0,true);
    const playlistId='RDAMVM'+target.id;
    const endpoint={watchEndpoint:{videoId:target.id,playlistId},
      commandMetadata:{webCommandMetadata:{url:'/watch?v='+target.id+'&list='+playlistId,webPageType:'WEB_PAGE_TYPE_WATCH'}}};
    const origin=document.querySelector('ytmusic-player-bar')||app;
    origin.dispatchEvent(new CustomEvent('yt-navigate',{bubbles:true,composed:true,detail:{endpoint}}));
    for(let n=0;n<55;n++){
      await new Promise(done=>setTimeout(done,50));
      if(initial.generation!==target.generation)return false;
      if(api()?.getVideoData?.().video_id===target.id && video()?.readyState>=2){
        video().pause();lastId=target.id;lastTitle='';lastPaused='';problem='';cueing=false;tick();return true;
      }
    }
    return false;
  };
  const samples=new Float32Array(512);
  function mix(){
    if (!output) return;
    output.gain.setTargetAtTime(gain,ctx.currentTime,0.012);
    filters.forEach((f,i)=>f.gain.setTargetAtTime(bands[i],ctx.currentTime,0.015));
  }
  async function attach(){
    const v=video(); if(!v || media?.mediaElement===v) return;
    const hostGraph = initial.host ? window.instinctPluginGraph : null;
    if(initial.host && !hostGraph) return;
    ctx ??= hostGraph?.context || new AudioContext({latencyHint:'playback'});
    await ctx.resume();
    if (!output) {
      output=ctx.createGain(); analyser=ctx.createAnalyser(); analyser.fftSize=512;
      filters=['lowshelf','peaking','highshelf'].map((type,i)=>{
        const f=ctx.createBiquadFilter(); f.type=type;f.frequency.value=[250,1100,4200][i];f.Q.value=.75;return f;
      });
      const limiter=ctx.createDynamicsCompressor();
      limiter.threshold.value=-2; limiter.knee.value=2; limiter.ratio.value=16;
      filters[0].connect(filters[1]).connect(filters[2]).connect(limiter).connect(output).connect(analyser).connect(ctx.destination);
      const input=ctx.createGain();
      vinyl=new VinylHistory(ctx,input,filters[0]);
      turn=speed=>vinyl.turn(speed);
      vinyl.input=input;
      mix();
    }
    const next=hostGraph?.input || sources.get(v) || ctx.createMediaElementSource(v);
    if(hostGraph) {
      try { next.disconnect(ctx.destination); } catch { /* Already routed through the mixer. */ }
    } else sources.set(v,next);
    if(media && media.node!==next)media.node.disconnect(vinyl.input);
    if(media?.node!==next)next.connect(vinyl.input);
    media={node:next,mediaElement:v};
  }
  function armAudio(){
    building??=attach().catch(()=>{problem='Falha no processamento de áudio.';video()?.pause();wanted=false;}).finally(()=>{building=null;});
  }
  function nextTrack(previous=false){
    const player=api();
    if (!player || transitioning) return;
    const current=player.getVideoData?.().video_id;
    wanted=true;holdId='';transitioning=true;
    const next=document.querySelector(previous?'ytmusic-player-bar .previous-button':'ytmusic-player-bar .next-button');
    if(previous && vTime()>2)player.seekTo?.(0,true);
    if(next && !next.disabled) next.click();
    else if(previous)player.previousVideo?.();
    else player.nextVideo?.();
    clearTimeout(stalledNext);
    stalledNext=setTimeout(()=>{
      transitioning=false;
      if(api()?.getVideoData?.().video_id===current && video()?.ended) {wanted=false;problem='Fim das recomendações do YouTube.';}
    },4500);
  }
  function vTime(){return video()?.currentTime||0;}
  // YT Music can advance its radio queue before dispatching the media ended event.
  // Park the deck on the last audio block when the DJ has disabled its radio.
  function stopAtEnd(){
    if((auto && !queued) || !wanted || transitioning || api()?.classList.contains('ad-showing')) return;
    const v=video();
    if(!v || v.paused || !Number.isFinite(v.duration) || v.duration<=1 || v.duration-v.currentTime>0.3)return;
    if(queued){advanceQueue();return;}
    wanted=false;holdId=lastId;v.pause();
  }
  setInterval(stopAtEnd,75);
  document.addEventListener('timeupdate',stopAtEnd,true);
  document.addEventListener('play',e=>{
    if(e.target!==video()) return;
    if(!wanted){e.target.pause();return;}
    armAudio();
  },true);
  document.addEventListener('ended',e=>{
    if(e.target!==video()) return;
    if(api()?.classList.contains('ad-showing'))return;
    if(queued && wanted){e.stopImmediatePropagation();advanceQueue();return;}
    if(!auto){wanted=false;holdId=lastId;e.stopImmediatePropagation();return;}
    if(!wanted)return;
    const finished=lastId;
    clearTimeout(stalledNext);
    stalledNext=setTimeout(()=>{if(wanted&&auto&&lastId===finished&&video()?.ended)nextTrack();},1300);
  },true);
  bridge.listen(cmd=>{
    const v=video();
    if(cmd.type==='queue'){queued=cmd.available;return;}
    if(cmd.type==='start'){startPending=true;tick();return;}
    if(cmd.type==='hold-end'){advancing=false;holdId=lastId;tick();return;}
    if(cmd.type==='next')advancing=false;
    if(cmd.type==='mix'){auto=cmd.auto;gain=cmd.gain;bands=cmd.bands;mix();return;}
    if(!v) return;
    if(cmd.type==='play'){
      startPending=false;
      wanted=v.paused;
      if(holdId && wanted)api()?.seekTo?.(0,true);
      holdId='';problem='';
      if(wanted){armAudio();api()?.playVideo?.();v.play().catch(()=>{});}else v.pause();
    }
    if(cmd.type==='seek' && Number.isFinite(v.duration)) {const t=Math.min(v.duration,Math.max(0,cmd.time));api()?.seekTo?.(t,true);}
    if(cmd.type==='scratch')turn?.(cmd.speed);
    if(cmd.type==='next')nextTrack();
    if(cmd.type==='previous')nextTrack(true);
  });
  let lastPaused='',lastWasAd=false;
  function tick(){
    if(cueing || advancing)return;
    const p=api(),v=video(),data=p?.getVideoData?.()||{};
    if(!p||!v){if(performance.now()-started>14000)report({error:'O player não carregou. Confira a conexão.'});return;}
    const id=data.video_id||lastId;
    if(restoring)return;
    const ad=p.classList.contains('ad-showing');
    if(startPending && data.video_id && v.readyState>=1){
      startPending=false;wanted=true;holdId='';
      armAudio();p.playVideo?.();v.play().catch(()=>{});
    }
    // A native radio transition can arrive without an ended event. Never treat an ad as a track.
    const switchedTrack = id!==lastId && !transitioning && lastTitle && !ad && !lastWasAd;
    lastWasAd=ad;
    if(queued && wanted && switchedTrack){
      advanceQueue();return;
    }
    if(switchedTrack && !auto){
      wanted=false;restoring=true;v.pause();
      report({restore:lastId,title:lastTitle});
      return;
    }
    if(id!==lastId){lastId=id;transitioning=false;clearTimeout(stalledNext);problem='';}
    if(data.title)lastTitle=data.title;
    if(!wanted && !v.paused)v.pause();
    if(wanted&&!v.paused&&media?.mediaElement!==v)armAudio();
    let peak=0;
    if(analyser&&!v.paused){
      analyser.getFloatTimeDomainData(samples);
      for(const sample of samples)peak=Math.max(peak,Math.abs(sample));
    }
    const fail=p.getPlayerState?.()===-1 && document.querySelector('.ytp-error-content-wrap')?.innerText.trim();
    const state={id,title:data.title,artist:data.author,playing:!v.paused&&!v.ended,
      time:v.currentTime||0,duration:Number.isFinite(v.duration)?v.duration:0,peak,
      ready:!!data.video_id&&!!v.readyState,ended:!!holdId||v.ended,error:fail||problem,
      scratch:!!vinyl,routed:media?.mediaElement===v,ad:p.classList.contains('ad-showing')};
    const snapshot=v.paused ? JSON.stringify(state) : '';
    if(snapshot && snapshot===lastPaused)return;
    lastPaused=snapshot;report(state);
  }
  // Update the load lock on transport changes without waiting for the next meter sample.
  for (const event of ['play', 'pause']) {
    document.addEventListener(event, e => {
      if (e.target === video()) tick();
    }, true);
  }
  setInterval(tick,180);tick();
}

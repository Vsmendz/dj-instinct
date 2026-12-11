import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../app/engine.js',import.meta.url),'utf8');

function player(auto, queued) {
  const listeners = {}, reports = [], intervals = {};
  let send, ad = false, id = 'FGBhQbmPwH8';
  const video = {
    paused:true, ended:false, readyState:4, duration:200, currentTime:0,
    play(){this.paused=false;return Promise.resolve();},
    pause(){this.paused=true;},
  };
  const api = {
    getVideoData:()=>({video_id:id,title:id}),
    classList:{contains:()=>ad},
  };
  const context = {
    window:{consolePlayer:{report:s=>reports.push(s),listen:fn=>{send=fn;}}},
    document:{
      querySelector:sel=>sel==='video'?video:sel==='#movie_player'?api:null,
      addEventListener:(name,fn)=>(listeners[name]??=[]).push(fn),
    },
    location:{href:'https://music.youtube.com/watch?v='+id},
    URL,performance,clearTimeout,setTimeout,
    setInterval:(fn,delay)=>{intervals[delay]=fn;},
  };
  vm.runInNewContext('('+source+')(null,'+JSON.stringify({host:true,auto,generation:9})+')',context);
  send({type:'queue',available:queued});
  send({type:'start'});
  return {
    video,send,
    advances:()=>reports.filter(r=>r.queueEnd).length,
    tick:intervals[180],nearEnd:intervals[75],
    setAd:value=>{ad=value;},changeTrack:()=>{id='sOS9aOIXPEk';},
    end:()=>listeners.ended.forEach(fn=>fn({target:video,stopImmediatePropagation(){}})),
  };
}

test('queue has priority even with recommendations off, and overlapping end events fire once',()=>{
  for(const auto of [true,false]){
    const p=player(auto,true);
    p.video.currentTime=199.96;
    p.nearEnd();p.end();p.nearEnd();
    assert.equal(p.advances(),1);
    assert.equal(p.video.paused,true);
  }
});

test('an empty queue respects the radio preference and an ad cannot advance the queue',()=>{
  const p=player(true,true);
  p.video.currentTime=199.96;
  p.setAd(true);p.nearEnd();p.end();
  assert.equal(p.advances(),0);
  p.setAd(false);p.send({type:'queue',available:false});p.nearEnd();
  assert.equal(p.video.paused,false);
  assert.equal(p.advances(),0);
  const stopped=player(false,false);
  stopped.video.currentTime=199.96;stopped.nearEnd();
  assert.equal(stopped.video.paused,true);
  assert.equal(stopped.advances(),0);
});

test('native radio cannot jump ahead of a queued song when ended is missing',()=>{
  const p=player(true,true);
  p.changeTrack();p.tick();p.tick();
  assert.equal(p.advances(),1);
});

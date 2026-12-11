// Capture stereo samples only when the user moves the wheel. Continuous playback
// and the short return fade run on the native Web Audio rendering thread.
class VinylHistory {
  constructor(context, input, destination) {
    this.context = context;
    this.dry = context.createGain();
    this.wet = context.createGain();
    this.wet.gain.value = 0;
    input.connect(this.dry).connect(destination);
    this.wet.connect(destination);
    const split = context.createChannelSplitter(2);
    input.connect(split);
    this.taps = [0, 1].map(channel => {
      const tap = context.createAnalyser();
      tap.fftSize = 32768;
      split.connect(tap, channel);
      return tap;
    });
  }

  turn(speed) {
    if (!Number.isFinite(speed) || !speed) return;
    const ctx = this.context;
    const now = ctx.currentTime;
    const backwards = speed < 0;
    if (!this.voice || this.until <= now || this.backwards !== backwards) {
      const size = this.taps[0].fftSize;
      const buffer = ctx.createBuffer(2, size, ctx.sampleRate);
      this.taps.forEach((tap, ch) => {
        const samples = buffer.getChannelData(ch);
        tap.getFloatTimeDomainData(samples);
        if (backwards) samples.reverse();
      });
      const voice = ctx.createBufferSource();
      const envelope = ctx.createGain();
      envelope.gain.setValueAtTime(0, now);
      envelope.gain.linearRampToValueAtTime(1, now + 0.006);
      voice.buffer = buffer;
      voice.loop = true;
      voice.connect(envelope).connect(this.wet);
      voice.onended = () => { voice.disconnect(); envelope.disconnect(); };
      if (this.voice) {
        this.envelope.gain.cancelAndHoldAtTime(now);
        this.envelope.gain.linearRampToValueAtTime(0, now + 0.006);
        this.voice.stop(now + 0.008);
      }
      voice.start(now, backwards ? 0 : buffer.duration * 0.55);
      this.voice = voice;
      this.envelope = envelope;
      this.backwards = backwards;
    }
    this.voice.playbackRate.setTargetAtTime(Math.min(4,Math.max(.3,Math.abs(speed))),now,.005);
    this.until = now + .13;
    for (const [param, target] of [[this.dry.gain,0],[this.wet.gain,1]]) {
      param.cancelAndHoldAtTime(now);
      param.linearRampToValueAtTime(target,now+.006);
      param.setValueAtTime(target,this.until);
      param.linearRampToValueAtTime(1-target,this.until+.012);
    }
    this.voice.stop(this.until+.016);
  }
}

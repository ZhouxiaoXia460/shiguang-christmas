/* 拾光圣诞 · 生成式音乐盒（Web Audio，无外部音频文件） */
(function () {
  'use strict';
  const XmasAudio = (function () {
    let ctx = null, master = null, musicBus = null, bellBus = null, delay = null, delayGain = null;
    let started = false, enabled = true, melodyTimer = null, padTimer = null;
    const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98];
    const chords = [
      [349.23, 440.0, 523.25, 659.25],   // Fmaj7
      [261.63, 329.63, 392.0, 493.88],   // Cmaj7
      [293.66, 349.23, 440.0, 523.25],   // Dm7
      [233.08, 293.66, 349.23, 440.0]    // Bbmaj7
    ];
    let chordIdx = 0;

    function ensure() {
      if (ctx) return true;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = .7; master.connect(ctx.destination);
      musicBus = ctx.createGain(); musicBus.gain.value = .20; musicBus.connect(master);
      bellBus = ctx.createGain(); bellBus.gain.value = .30; bellBus.connect(master);
      delay = ctx.createDelay(1.2); delay.delayTime.value = .34;
      delayGain = ctx.createGain(); delayGain.gain.value = .28;
      delay.connect(delayGain); delayGain.connect(delay); delayGain.connect(musicBus);
      return true;
    }

    function tone(freq, when, dur, gain, type, bus) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type || 'sine'; o.frequency.value = freq;
      const t = when || ctx.currentTime;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + .02);
      g.gain.exponentialRampToValueAtTime(.0001, t + dur);
      o.connect(g); g.connect(bus || musicBus);
      if (bus === musicBus && delay) { const dg = ctx.createGain(); dg.gain.value = .35; g.connect(dg); dg.connect(delay); }
      o.start(t); o.stop(t + dur + .05);
    }

    function pad() {
      if (!ctx || !enabled) return;
      const ch = chords[chordIdx % chords.length]; chordIdx++;
      const t = ctx.currentTime;
      ch.forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = i === 0 ? 'triangle' : 'sine';
        o.frequency.value = f / (i === 0 ? 2 : 1);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(.035, t + 2.2);
        g.gain.linearRampToValueAtTime(.0001, t + 8.5);
        o.connect(g); g.connect(musicBus);
        o.start(t); o.stop(t + 9);
      });
    }

    function melody() {
      if (!ctx || !enabled) return;
      const n = scale[Math.floor(Math.random() * scale.length)];
      const t = ctx.currentTime + Math.random() * .1;
      tone(n, t, 1.6, .10, 'sine');
      if (Math.random() < .5) tone(n * 2, t + .09, 1.0, .035, 'sine');
      if (Math.random() < .3) tone(n / 2, t + .02, 2.0, .04, 'triangle');
    }

    function bells() {
      if (!ctx || !enabled) return;
      const t = ctx.currentTime;
      const dur = .5;
      const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.4);
      const src = ctx.createBufferSource(); src.buffer = buf;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 6800; bp.Q.value = 1.6;
      const g = ctx.createGain(); g.gain.value = .20;
      src.connect(bp); bp.connect(g); g.connect(master);
      src.start(t);
    }

    function chime(open) {
      if (!ctx || !enabled) return;
      const t = ctx.currentTime;
      if (open) { tone(1046.5, t, .7, .12, 'sine', bellBus); tone(1318.5, t + .06, .9, .09, 'sine', bellBus); }
      else { tone(1318.5, t, .5, .09, 'sine', bellBus); }
    }

    function start() {
      if (started) return;
      if (!ensure()) return;
      started = true;
      if (ctx.state === 'suspended') ctx.resume();
      pad(); padTimer = setInterval(pad, 8000);
      melodyTimer = setInterval(() => { if (Math.random() < .75) melody(); }, 1900);
    }

    function setEnabled(v) {
      enabled = !!v;
      if (!ctx) return;
      const t = ctx.currentTime;
      musicBus.gain.cancelScheduledValues(t);
      musicBus.gain.linearRampToValueAtTime(enabled ? .20 : 0, t + .4);
      bellBus.gain.cancelScheduledValues(t);
      bellBus.gain.linearRampToValueAtTime(enabled ? .30 : 0, t + .3);
    }

    return { start, bells, chime, setEnabled, get started() { return started; } };
  })();
  window.XmasAudio = XmasAudio;
})();

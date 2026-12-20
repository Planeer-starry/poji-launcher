/* Poji MIDI Studio
 * No external dependencies: SMF parser, Web Audio synth (Roland-inspired
 * emulations: SC-55 / JV-1080 / Juno-106 / D-50 / TR-808 / TB-303), a small
 * generative arranger, piano-roll view and Standard MIDI File export.
 */
(function () {
  'use strict';

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT_NAMES = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };
  const MODE_LABELS = { major: '大调', minor: '小调', dorian: '多利亚', lydian: '利底亚', mixolydian: '混合利底亚', phrygian: '弗里几亚' };
  const ROOT_TO_PC = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
  const SCALES = {
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    lydian: [0, 2, 4, 6, 7, 9, 11],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
  };
  const NOTE_COLORS = ['#6fc3df', '#f2a98c', '#b8a3ef', '#8fd6b1', '#f3cf7a', '#e790a9', '#83b4f3', '#d3b58b'];

  const PRESETS = [
    { id: 'jv_fantasia', name: 'JV-1080 · Fantasia Pad', short: 'JV-1080 Fantasia', family: 'pad', gm: 88, desc: '慢起音、合唱失谐的 90 年代大 Pad' },
    { id: 'jv_strings', name: 'JV-1080 · 弦乐合奏', short: 'JV-1080 Strings', family: 'strings', gm: 48, desc: '厚实弦乐群，适合铺底与副歌' },
    { id: 'jv_choir', name: 'JV-1080 · 合唱', short: 'JV-1080 Choir', family: 'choir', gm: 52, desc: '柔和的合成人声 Pad' },
    { id: 'jv_piano', name: 'SC-55 · 钢琴', short: 'SC-55 Piano', family: 'piano', gm: 0, desc: 'GS 风格明亮钢琴' },
    { id: 'jv_epiano', name: 'JV-1080 · 电钢琴', short: 'JV-1080 E.Piano', family: 'epiano', gm: 4, desc: '清脆 FM 电钢，Citypop 标配' },
    { id: 'd50_bell', name: 'D-50 · 钟琴', short: 'D-50 Bell', family: 'bell', gm: 14, desc: 'FM 玻璃钟声与闪亮泛音' },
    { id: 'juno_pad', name: 'Juno-106 · 复古 Pad', short: 'Juno-106 Pad', family: 'pad', gm: 89, desc: '模拟锯齿与合唱，温暖复古' },
    { id: 'juno_poly', name: 'Juno-106 · 复音合成', short: 'Juno-106 Poly', family: 'poly', gm: 90, desc: '适合琶音与和弦的模拟复音' },
    { id: 'jd_lead', name: 'JD-800 · 合成主音', short: 'JD-800 Lead', family: 'lead', gm: 81, desc: '明亮带滤波的 90 年代主音' },
    { id: 'tb303', name: 'TB-303 · 酸性贝斯', short: 'TB-303 Acid', family: 'bass', gm: 38, desc: '锯齿 + 高共鸣低通，酸性律动' },
    { id: 'tr808', name: 'TR-808 · 鼓组', short: 'TR-808 Kit', family: 'drums', gm: 0, desc: '模拟底鼓、军鼓、踩镲与拍手' },
    { id: 'sc_bass', name: 'SC-55 · 指弹贝斯', short: 'SC-55 Finger Bass', family: 'bass', gm: 33, desc: '圆润的指弹电贝斯' },
    { id: 'sc_organ', name: 'SC-55 · 风琴', short: 'SC-55 Organ', family: 'organ', gm: 16, desc: '拉杆风琴，适合福音/放克' },
    { id: 'sc_pluck', name: 'SC-55 · 拨弦', short: 'SC-55 Pluck', family: 'pluck', gm: 24, desc: '尼龙/钢弦拨弦质感' },
    { id: 'sc_brass', name: 'SC-55 · 铜管', short: 'SC-55 Brass', family: 'brass', gm: 61, desc: '合成铜管合奏，适合 Funk/Jazz' },
    { id: 'sc_flute', name: 'SC-55 · 长笛', short: 'SC-55 Flute', family: 'flute', gm: 73, desc: '轻柔长笛，适合抒情旋律' },
    // --- Expanded tone bank: guitars / Jupiter / SH-101 / Juno bass / classic drum machines ---
    { id: 'jc120_chorus', name: 'JC-120 · 合唱清音吉他', short: 'JC-120 Chorus', family: 'guitar', gm: 27, desc: 'Roland JC-120 风格合唱清音，后朋克/梦幻流行标志性 jangle' },
    { id: 'jc120_muted', name: 'JC-120 · 闷音节奏吉他', short: 'JC-120 Muted', family: 'guitar', gm: 28, desc: '短促闷音拨弦，适合切分节奏与摇滚伴奏' },
    { id: 'od_guitar', name: 'OD · 过载吉他', short: 'OD Guitar', family: 'guitar', gm: 30, desc: '轻度过载的主音/节奏吉他，颗粒感清晰' },
    { id: 'jupiter_pad', name: 'Jupiter-8 · 复古 Pad', short: 'Jupiter-8 Pad', family: 'pad', gm: 89, desc: 'Jupiter-8 风格双振荡器宽 Pad，温暖而有模拟感' },
    { id: 'jupiter_brass', name: 'Jupiter-8 · 合成铜管', short: 'Jupiter-8 Brass', family: 'brass', gm: 62, desc: 'Jupiter-8 风格合成铜管，带滤波包络' },
    { id: 'sh101_bass', name: 'SH-101 · 合成贝斯', short: 'SH-101 Bass', family: 'bass', gm: 38, desc: 'SH-101 风格方波/锯齿贝斯，后朋克与新浪潮常用' },
    { id: 'sh101_lead', name: 'SH-101 · 合成主音', short: 'SH-101 Lead', family: 'lead', gm: 81, desc: 'SH-101 风格带滤波与颤音的合成主音' },
    { id: 'juno_bass', name: 'Juno-106 · 贝斯', short: 'Juno-106 Bass', family: 'bass', gm: 39, desc: 'Juno-106 风格温暖圆润的合成贝斯' },
    { id: 'cr78', name: 'CR-78 · 鼓机', short: 'CR-78 Kit', family: 'drums', gm: 0, desc: 'Roland CR-78 风格柔和模拟鼓机，复古而克制' },
    { id: 'tr606', name: 'TR-606 · 鼓机', short: 'TR-606 Kit', family: 'drums', gm: 0, desc: 'Roland TR-606 风格紧致鼓机，后朋克经典律动' },
    { id: 'tr707', name: 'TR-707 · 鼓机', short: 'TR-707 Kit', family: 'drums', gm: 0, desc: 'Roland TR-707 风格数字鼓机，80 年代 New Wave/合成器流行' },
  ];
  const PRESET_MAP = Object.fromEntries(PRESETS.map((p) => [p.id, p]));
  const MELODIC_PRESETS = PRESETS.filter((p) => p.family !== 'drums');
  const DRUM_PRESETS = PRESETS.filter((p) => p.family === 'drums');
  const GUITAR_PRESETS = PRESETS.filter((p) => p.family === 'guitar');
  const GM_NAMES = [
    'Acoustic Grand Piano', 'Bright Acoustic Piano', 'Electric Grand Piano', 'Honky-tonk Piano', 'Electric Piano 1', 'Electric Piano 2', 'Harpsichord', 'Clavinet',
    'Celesta', 'Glockenspiel', 'Music Box', 'Vibraphone', 'Marimba', 'Xylophone', 'Tubular Bells', 'Dulcimer',
    'Drawbar Organ', 'Percussive Organ', 'Rock Organ', 'Church Organ', 'Reed Organ', 'Accordion', 'Harmonica', 'Tango Accordion',
    'Acoustic Guitar (nylon)', 'Acoustic Guitar (steel)', 'Electric Guitar (jazz)', 'Electric Guitar (clean)', 'Electric Guitar (muted)', 'Overdriven Guitar', 'Distortion Guitar', 'Guitar Harmonics',
    'Acoustic Bass', 'Electric Bass (finger)', 'Electric Bass (pick)', 'Fretless Bass', 'Slap Bass 1', 'Slap Bass 2', 'Synth Bass 1', 'Synth Bass 2',
    'Violin', 'Viola', 'Cello', 'Contrabass', 'Tremolo Strings', 'Pizzicato Strings', 'Orchestral Harp', 'Timpani',
    'String Ensemble 1', 'String Ensemble 2', 'Synth Strings 1', 'Synth Strings 2', 'Choir Aahs', 'Voice Oohs', 'Synth Voice', 'Orchestra Hit',
    'Trumpet', 'Trombone', 'Tuba', 'Muted Trumpet', 'French Horn', 'Brass Section', 'Synth Brass 1', 'Synth Brass 2',
    'Soprano Sax', 'Alto Sax', 'Tenor Sax', 'Baritone Sax', 'Oboe', 'English Horn', 'Bassoon', 'Clarinet',
    'Piccolo', 'Flute', 'Recorder', 'Pan Flute', 'Blown Bottle', 'Shakuhachi', 'Whistle', 'Ocarina',
    'Lead 1 (square)', 'Lead 2 (sawtooth)', 'Lead 3 (calliope)', 'Lead 4 (chiff)', 'Lead 5 (charang)', 'Lead 6 (voice)', 'Lead 7 (fifths)', 'Lead 8 (bass + lead)',
    'Pad 1 (new age)', 'Pad 2 (warm)', 'Pad 3 (polysynth)', 'Pad 4 (choir)', 'Pad 5 (bowed)', 'Pad 6 (metallic)', 'Pad 7 (halo)', 'Pad 8 (sweep)',
    'FX 1 (rain)', 'FX 2 (soundtrack)', 'FX 3 (crystal)', 'FX 4 (atmosphere)', 'FX 5 (brightness)', 'FX 6 (goblins)', 'FX 7 (echoes)', 'FX 8 (sci-fi)',
    'Sitar', 'Banjo', 'Shamisen', 'Koto', 'Kalimba', 'Bag pipe', 'Fiddle', 'Shanai',
    'Tinkle Bell', 'Agogo', 'Steel Drums', 'Woodblock', 'Taiko Drum', 'Melodic Tom', 'Synth Drum', 'Reverse Cymbal',
    'Guitar Fret Noise', 'Breath Noise', 'Seashore', 'Bird Tweet', 'Telephone Ring', 'Helicopter', 'Applause', 'Gunshot',
  ];
  const DRUM_NOTES = {
    35: 'kick', 36: 'kick', 37: 'rim', 38: 'snare', 39: 'clap', 40: 'snare', 41: 'tom', 42: 'hat', 43: 'tom', 44: 'hat',
    45: 'tom', 46: 'openhat', 47: 'tom', 48: 'tom', 49: 'crash', 50: 'tom', 51: 'ride', 52: 'crash', 53: 'ride', 54: 'tamb',
    55: 'crash', 56: 'cowbell', 57: 'crash', 58: 'tom', 59: 'ride', 60: 'tom', 61: 'tom', 62: 'tom', 63: 'tom',
  };

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmtTime(sec) { sec = Math.max(0, Number(sec) || 0); const m = Math.floor(sec / 60); const s = Math.floor(sec % 60); return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`; }
  function noteLabel(midi) { const m = Math.round(midi); return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`; }
  function keyDisplay(key, mode) { return key ? `${key} ${MODE_LABELS[mode] || mode || '大调'}` : '未检测'; }
  function hashString(s) { let h = 2166136261; for (let i = 0; i < String(s).length; i++) { h ^= String(s).charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function mulberry32(seed) { let a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function autoPreset(program, isDrum) {
    if (isDrum) return 'tr808';
    const p = Number(program) || 0;
    if (p <= 3) return 'jv_piano';
    if (p <= 7) return 'jv_epiano';
    if (p <= 15) return 'd50_bell';
    if (p <= 23) return 'sc_organ';
    if (p <= 25) return 'sc_pluck';
    if (p <= 27) return 'jc120_chorus';
    if (p === 28) return 'jc120_muted';
    if (p <= 30) return 'od_guitar';
    if (p === 31) return 'jc120_chorus';
    if (p <= 37) return 'sc_bass';
    if (p === 38) return 'sh101_bass';
    if (p === 39) return 'juno_bass';
    if (p <= 47) return 'jv_strings';
    if (p <= 51) return 'jv_strings';
    if (p <= 55) return 'jv_choir';
    if (p <= 59) return 'sc_brass';
    if (p <= 63) return 'jupiter_brass';
    if (p <= 71) return 'sc_brass';
    if (p <= 79) return 'sc_flute';
    if (p === 80) return 'sh101_lead';
    if (p <= 87) return 'jd_lead';
    if (p <= 89) return 'jupiter_pad';
    if (p <= 95) return 'jv_fantasia';
    if (p <= 103) return 'd50_bell';
    if (p <= 111) return 'sc_pluck';
    if (p <= 119) return 'd50_bell';
    return 'd50_bell';
  }

  /* ======================================================================
     Web Audio synth (Roland-inspired emulations; not original ROM samples)
     ====================================================================== */
  const A = { ctx: null, master: null, comp: null, reverb: null, reverbGain: null, noise: null, voices: new Set(), volume: 0.72 };
  function ensureAudio() {
    if (A.ctx) return A.ctx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error('此浏览器不支持 Web Audio');
    const ctx = new Ctx();
    A.ctx = ctx;
    A.master = ctx.createGain();
    A.master.gain.value = A.volume;
    A.comp = ctx.createDynamicsCompressor();
    A.comp.threshold.value = -16; A.comp.knee.value = 18; A.comp.ratio.value = 4; A.comp.attack.value = 0.006; A.comp.release.value = 0.22;
    A.master.connect(A.comp);
    A.comp.connect(ctx.destination);
    // Light algorithmic reverb made from a decaying noise impulse.
    try {
      const len = Math.floor(ctx.sampleRate * 2.1);
      const imp = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = imp.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
      }
      A.reverb = ctx.createConvolver(); A.reverb.buffer = imp;
      A.reverbGain = ctx.createGain(); A.reverbGain.gain.value = 0.22;
      A.master.connect(A.reverb); A.reverb.connect(A.reverbGain); A.reverbGain.connect(A.comp);
    } catch (_) { /* reverb is optional */ }
    return ctx;
  }
  function getNoise(ctx) {
    if (A.noise && A.noise.sampleRate === ctx.sampleRate) return A.noise;
    const len = Math.floor(ctx.sampleRate * 1.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    A.noise = buf;
    return buf;
  }
  function voiceBag() { const bag = { sources: [], gains: [] }; A.voices.add(bag); return bag; }
  function addSource(bag, src) { bag.sources.push(src); return src; }
  function addGain(bag, node, dest, pan) {
    bag.gains.push(node);
    if (pan && A.ctx.createStereoPanner) {
      const p = A.ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1);
      node.connect(p); p.connect(dest || A.master);
    } else {
      node.connect(dest || A.master);
    }
    return node;
  }
  function stopVoices() {
    const ctx = A.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const bag of A.voices) {
      for (const g of bag.gains) {
        try { g.gain.cancelScheduledValues(now); g.gain.setTargetAtTime(0.0001, now, 0.018); } catch (_) {}
      }
      for (const s of bag.sources) {
        try { s.stop(now + 0.06); } catch (_) {}
      }
    }
    A.voices.clear();
  }
  function setVolume(v) {
    A.volume = clamp(Number(v) || 0, 0, 1);
    if (A.master) A.master.gain.setTargetAtTime(A.volume, A.ctx.currentTime, 0.03);
  }

  function holdEnv(param, when, peak, attack, decay, sustain, dur, release) {
    const end = when + Math.max(0.06, dur);
    const a = Math.min(attack, Math.max(0.005, dur * 0.5));
    const d = Math.min(decay, Math.max(0.01, dur * 0.6));
    param.setValueAtTime(0.0001, when);
    param.exponentialRampToValueAtTime(Math.max(0.0003, peak), when + a);
    param.exponentialRampToValueAtTime(Math.max(0.0003, peak * sustain), when + a + d);
    param.setValueAtTime(Math.max(0.0003, peak * sustain), Math.max(when + a + d, end - 0.01));
    param.exponentialRampToValueAtTime(0.0001, end + release);
  }
  function decayEnv(param, when, peak, attack, decay) {
    param.setValueAtTime(0.0001, when);
    param.exponentialRampToValueAtTime(Math.max(0.0003, peak), when + Math.max(0.002, attack));
    param.exponentialRampToValueAtTime(0.0001, when + Math.max(0.03, decay));
  }
  function osc(ctx, type, freq, when, stopAt) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, when); o.start(when); o.stop(stopAt);
    return o;
  }
  function filt(ctx, type, freq, q) {
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q == null ? 0.8 : q;
    return f;
  }
  function fmVoice(when, dur, freq, ratio, index, peak, decay, pan) {
    const ctx = A.ctx, bag = voiceBag();
    const carrier = addSource(bag, osc(ctx, 'sine', freq, when, when + Math.max(0.12, dur) + decay + 0.2));
    const mod = addSource(bag, osc(ctx, 'sine', freq * ratio, when, when + Math.max(0.12, dur) + decay + 0.2));
    const modGain = ctx.createGain();
    modGain.gain.setValueAtTime(Math.max(0.01, freq * index), when);
    modGain.gain.exponentialRampToValueAtTime(Math.max(0.001, freq * index * 0.08), when + decay);
    mod.connect(modGain); modGain.connect(carrier.frequency);
    const g = ctx.createGain(); addGain(bag, g, A.master, pan);
    decayEnv(g.gain, when, peak, 0.006, decay);
    carrier.connect(g);
    if (dur > 0.5) { // soft octave shimmer for bells
      const sh = addSource(bag, osc(ctx, 'sine', freq * 2.002, when, when + dur + decay + 0.2));
      const sg = ctx.createGain(); decayEnv(sg.gain, when, peak * 0.16, 0.01, decay * 0.8); sh.connect(sg); addGain(bag, sg, A.master, pan);
    }
  }

  function distortionCurve(amount) {
    const k = Math.max(0.01, Number(amount) || 0) * 6;
    const n = 1024; const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * k) / Math.tanh(k);
    }
    return curve;
  }
  /* Karplus-Strong plucked string, with optional JC-120 style chorus and overdrive. */
  function guitarPluck(when, dur, freq, vel, pan, opts) {
    const ctx = A.ctx, bag = voiceBag(); const o = opts || {};
    const out = ctx.createGain(); addGain(bag, out, A.master, pan);
    const length = Math.max(0.06, dur);
    // short filtered noise burst excites the delay-line string
    const noise = addSource(bag, ctx.createBufferSource()); noise.buffer = getNoise(ctx); noise.loop = false;
    noise.start(when); noise.stop(when + 0.12);
    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.0001, when); nEnv.gain.exponentialRampToValueAtTime(0.9, when + 0.006);
    nEnv.gain.exponentialRampToValueAtTime(0.0001, when + 0.09);
    const excite = filt(ctx, 'lowpass', Math.min(6500, Math.max(1100, freq * 5.5)), 0.6);
    noise.connect(nEnv); nEnv.connect(excite);
    const delay = ctx.createDelay(0.08);
    delay.delayTime.value = Math.min(0.075, Math.max(0.001, 1 / Math.max(35, freq)));
    const fb = ctx.createGain(); fb.gain.value = o.feedback == null ? 0.92 : o.feedback;
    const damp = filt(ctx, 'lowpass', o.damp || 3200, 0.5);
    excite.connect(delay); delay.connect(damp); damp.connect(fb); fb.connect(delay);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, when); amp.gain.exponentialRampToValueAtTime(Math.max(0.12, 0.5 + vel * 0.35), when + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, when + length + (o.sustain || 0.35));
    delay.connect(amp);
    // stop the feedback loop after the note rings out
    fb.gain.setValueAtTime(fb.gain.value, when + length + 0.18);
    fb.gain.exponentialRampToValueAtTime(0.0001, when + length + 0.55);
    let post = amp;
    if (o.distortion) {
      const ws = ctx.createWaveShaper(); ws.curve = distortionCurve(o.distortion); ws.oversample = '2x';
      amp.connect(ws); post = ws;
    }
    post.connect(out);
    out.gain.value = o.level == null ? 0.7 : o.level;
    if (o.chorus) {
      const cd = ctx.createDelay(0.06); cd.delayTime.value = 0.014;
      const lfo = addSource(bag, osc(ctx, 'sine', 0.42, when, when + length + 0.7));
      const lg = ctx.createGain(); lg.gain.value = 0.0045; lfo.connect(lg); lg.connect(cd.delayTime);
      const wet = ctx.createGain(); wet.gain.value = 0.65;
      post.connect(cd); cd.connect(wet); wet.connect(out);
    }
  }
  function sawSquareVoice(when, dur, freq, vel, pan, opts) {
    const ctx = A.ctx, bag = voiceBag(), o = opts || {}; const end = when + Math.max(0.1, dur) + (o.release || 0.35);
    const out = ctx.createGain(); addGain(bag, out, A.master, pan);
    const lp = filt(ctx, 'lowpass', o.cutoff || 1200, o.q == null ? 2 : o.q);
    lp.frequency.setValueAtTime(o.envStart || 2400, when);
    lp.frequency.exponentialRampToValueAtTime(Math.max(120, o.cutoff || 1200), when + Math.max(0.08, Math.min(0.6, dur * 0.8)));
    const defs = [['sawtooth', 0, o.saw == null ? 0.46 : o.saw], ['square', o.detune || 5, o.square == null ? 0.2 : o.square]];
    if (o.sub) defs.push(['sine', 0, o.sub]);
    defs.forEach(([type, cents, gain]) => {
      const oscNode = addSource(bag, osc(ctx, type, type === 'sine' ? freq / 2 : freq, when, end));
      oscNode.detune.value = cents;
      const g = ctx.createGain(); holdEnv(g.gain, when, gain, o.attack || 0.008, o.decay || 0.2, o.sustain == null ? 0.5 : o.sustain, Math.max(0.06, dur), o.release || 0.28);
      oscNode.connect(g); g.connect(lp);
    });
    lp.connect(out); out.gain.value = o.level == null ? 0.55 : o.level;
  }

  const Synth = {
    jv_piano(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(); const end = when + Math.max(0.25, dur) + 1.9;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 3200 + vel * 1600, 0.5);
      const o1 = addSource(bag, osc(ctx, 'triangle', freq, when, end));
      const o2 = addSource(bag, osc(ctx, 'sine', freq * 2.003, when, end));
      const o3 = addSource(bag, osc(ctx, 'sine', freq * 3.01, when, end));
      const g1 = ctx.createGain(), g2 = ctx.createGain(), g3 = ctx.createGain();
      decayEnv(g1.gain, when, 0.62, 0.004, Math.max(0.7, dur) + 1.1);
      decayEnv(g2.gain, when, 0.19, 0.004, 0.7);
      decayEnv(g3.gain, when, 0.08, 0.004, 0.35);
      o1.connect(g1); g1.connect(lp); o2.connect(g2); g2.connect(lp); o3.connect(g3); g3.connect(lp); lp.connect(out);
      out.gain.value = 0.55 + vel * 0.35;
    },
    jv_epiano(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag();
      const carrier = addSource(bag, osc(ctx, 'sine', freq, when, when + Math.max(0.2, dur) + 1.4));
      const mod = addSource(bag, osc(ctx, 'sine', freq * 2, when, when + Math.max(0.2, dur) + 1.4));
      const modGain = ctx.createGain();
      modGain.gain.setValueAtTime(Math.min(1800, freq * 2.4), when);
      modGain.gain.exponentialRampToValueAtTime(Math.max(0.02, freq * 0.08), when + 0.7);
      mod.connect(modGain); modGain.connect(carrier.frequency);
      const g = ctx.createGain(); addGain(bag, g, A.master, pan);
      holdEnv(g.gain, when, 0.42 + vel * 0.28, 0.006, 0.5, 0.28, Math.max(0.08, dur), 0.9);
      carrier.connect(g);
    },
    d50_bell(when, dur, freq, vel, pan) {
      fmVoice(when, Math.max(0.15, dur), freq, 3.5, 2.1, 0.34 + vel * 0.22, 1.5, pan);
      fmVoice(when, Math.max(0.15, dur), freq * 2.0, 2.0, 1.3, 0.1 + vel * 0.08, 1.1, pan);
    },
    jv_fantasia(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.2, dur) + 1.6;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 1500, 0.7);
      lp.frequency.setValueAtTime(700, when); lp.frequency.linearRampToValueAtTime(1700, when + Math.min(0.9, dur * 0.5 + 0.1));
      [['sawtooth', -7, 0.34], ['sawtooth', 6, 0.3], ['triangle', 0, 0.36]].forEach(([type, cents, gain]) => {
        const o = addSource(bag, osc(ctx, type, freq, when, end));
        o.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.45, 0.5, 0.72, Math.max(0.2, dur), 1.2);
        o.connect(g); g.connect(lp);
      });
      lp.connect(out); out.gain.value = 0.34 + vel * 0.25;
    },
    jv_strings(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.2, dur) + 0.8;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 2700, 0.6);
      [['sawtooth', -9, 0.28], ['sawtooth', 0, 0.34], ['sawtooth', 8, 0.26]].forEach(([type, cents, gain]) => {
        const o = addSource(bag, osc(ctx, type, freq, when, end)); o.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.2, 0.35, 0.8, Math.max(0.12, dur), 0.55);
        o.connect(g); g.connect(lp);
      });
      // gentle vibrato
      const lfo = addSource(bag, osc(ctx, 'sine', 5.1, when, end)); const lg = ctx.createGain(); lg.gain.value = 2.4; lfo.connect(lg);
      lp.connect(out); out.gain.value = 0.48 + vel * 0.3;
      void lg;
    },
    jv_choir(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.2, dur) + 0.9;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const bp1 = filt(ctx, 'bandpass', 720, 2.4), bp2 = filt(ctx, 'bandpass', 1150, 3.0);
      [['triangle', 0, 0.5], ['sine', 1.5, 0.25]].forEach(([type, mult, gain]) => {
        const o = addSource(bag, osc(ctx, type, freq * mult, when, end));
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.35, 0.4, 0.75, Math.max(0.15, dur), 0.8);
        o.connect(g); g.connect(bp1); g.connect(bp2);
      });
      bp1.connect(out); bp2.connect(out); out.gain.value = 0.42 + vel * 0.25;
    },
    juno_pad(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.2, dur) + 1.1;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 1100, 1.2);
      const lfo = addSource(bag, osc(ctx, 'sine', 0.33, when, end)); const lg = ctx.createGain(); lg.gain.value = 280;
      lfo.connect(lg); lg.connect(lp.frequency);
      [['sawtooth', -11, 0.33], ['sawtooth', 9, 0.3], ['square', 0, 0.12]].forEach(([type, cents, gain]) => {
        const o = addSource(bag, osc(ctx, type, freq, when, end)); o.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.32, 0.45, 0.72, Math.max(0.15, dur), 0.9);
        o.connect(g); g.connect(lp);
      });
      lp.connect(out); out.gain.value = 0.38 + vel * 0.26;
    },
    juno_poly(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.12, dur) + 0.5;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 1900, 1.6);
      lp.frequency.setValueAtTime(3000, when); lp.frequency.exponentialRampToValueAtTime(1200, when + 0.35);
      [['sawtooth', -6, 0.34], ['square', 6, 0.2]].forEach(([type, cents, gain]) => {
        const o = addSource(bag, osc(ctx, type, freq, when, end)); o.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.008, 0.18, 0.42, Math.max(0.06, dur), 0.32);
        o.connect(g); g.connect(lp);
      });
      lp.connect(out); out.gain.value = 0.46 + vel * 0.3;
    },
    jd_lead(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.12, dur) + 0.45;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 2400, 2.2);
      lp.frequency.setValueAtTime(3600, when); lp.frequency.exponentialRampToValueAtTime(1600, when + Math.min(0.5, dur * 0.7 + 0.05));
      [['sawtooth', -4, 0.4], ['square', 5, 0.22]].forEach(([type, cents, gain]) => {
        const o = addSource(bag, osc(ctx, type, freq, when, end)); o.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.012, 0.2, 0.62, Math.max(0.06, dur), 0.3);
        o.connect(g); g.connect(lp);
      });
      lp.connect(out); out.gain.value = 0.42 + vel * 0.3;
    },
    sc_bass(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.1, dur) + 0.35;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 760, 1.0);
      lp.frequency.setValueAtTime(1000, when); lp.frequency.exponentialRampToValueAtTime(420, when + 0.25);
      [['triangle', 0, 0.55], ['sawtooth', 0, 0.22]].forEach(([type, cents, gain]) => {
        const o = addSource(bag, osc(ctx, type, freq, when, end)); o.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.008, 0.18, 0.52, Math.max(0.06, dur), 0.24);
        o.connect(g); g.connect(lp);
      });
      lp.connect(out); out.gain.value = 0.55 + vel * 0.35;
    },
    tb303(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.1, dur) + 0.3;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 400, 12);
      lp.frequency.setValueAtTime(180 + vel * 1500, when);
      lp.frequency.exponentialRampToValueAtTime(220, when + Math.min(0.38, Math.max(0.16, dur * 0.9)));
      const o = addSource(bag, osc(ctx, 'sawtooth', freq, when, end));
      const sq = addSource(bag, osc(ctx, 'square', freq, when, end));
      const g = ctx.createGain(); holdEnv(g.gain, when, 0.62, 0.008, 0.16, 0.38, Math.max(0.06, dur), 0.22);
      const sg = ctx.createGain(); sg.gain.value = 0.18;
      o.connect(lp); sq.connect(sg); sg.connect(lp); lp.connect(g); g.connect(out);
      out.gain.value = 0.55 + vel * 0.35;
    },
    sc_organ(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.1, dur) + 0.25;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      [[1, 0.32], [2, 0.22], [3, 0.13], [4, 0.08]].forEach(([mult, gain]) => {
        const o = addSource(bag, osc(ctx, 'sine', freq * mult, when, end));
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.012, 0.05, 0.9, Math.max(0.06, dur), 0.16);
        o.connect(g); g.connect(out);
      });
      out.gain.value = 0.48 + vel * 0.28;
    },
    sc_pluck(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.12, dur) + 0.55;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 2400, 0.8);
      const o1 = addSource(bag, osc(ctx, 'triangle', freq, when, end));
      const o2 = addSource(bag, osc(ctx, 'sawtooth', freq * 1.002, when, end));
      const g1 = ctx.createGain(), g2 = ctx.createGain();
      decayEnv(g1.gain, when, 0.56, 0.004, 0.48 + Math.min(0.6, dur * 0.5)); decayEnv(g2.gain, when, 0.18, 0.004, 0.28);
      o1.connect(g1); g1.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(out);
      out.gain.value = 0.55 + vel * 0.32;
    },
    sc_brass(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.12, dur) + 0.35;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 1500, 1.4);
      lp.frequency.setValueAtTime(900, when); lp.frequency.exponentialRampToValueAtTime(2600, when + Math.min(0.16, Math.max(0.05, dur * 0.4)));
      [['sawtooth', -5, 0.38], ['sawtooth', 5, 0.3]].forEach(([type, cents, gain]) => {
        const o = addSource(bag, osc(ctx, type, freq, when, end)); o.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.035, 0.16, 0.7, Math.max(0.08, dur), 0.24);
        o.connect(g); g.connect(lp);
      });
      lp.connect(out); out.gain.value = 0.46 + vel * 0.32;
    },
    sc_flute(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.12, dur) + 0.35;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const o = addSource(bag, osc(ctx, 'sine', freq, when, end));
      const tri = addSource(bag, osc(ctx, 'triangle', freq, when, end));
      const vib = addSource(bag, osc(ctx, 'sine', 5.4, when, end)); const vg = ctx.createGain(); vg.gain.value = 3.2; vib.connect(vg); vg.connect(o.frequency); vg.connect(tri.frequency);
      const g = ctx.createGain(); holdEnv(g.gain, when, 0.34, 0.06, 0.12, 0.82, Math.max(0.08, dur), 0.22);
      const tg = ctx.createGain(); tg.gain.value = 0.16;
      o.connect(g); tri.connect(tg); tg.connect(g); g.connect(out);
      out.gain.value = 0.55 + vel * 0.3;
    },
    jc120_chorus(when, dur, freq, vel, pan) {
      guitarPluck(when, dur, freq, vel, pan, { feedback: 0.94, damp: 4700, chorus: true, distortion: 0.14, level: 0.62, sustain: 0.5 });
    },
    jc120_muted(when, dur, freq, vel, pan) {
      guitarPluck(when, dur, freq, vel, pan, { feedback: 0.82, damp: 1500, distortion: 0.1, level: 0.6, sustain: 0.12, chorus: false });
    },
    od_guitar(when, dur, freq, vel, pan) {
      guitarPluck(when, dur, freq, vel, pan, { feedback: 0.93, damp: 3000, distortion: 0.72, level: 0.55, sustain: 0.38 });
    },
    jupiter_pad(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.2, dur) + 1.3;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 1200, 0.9);
      lp.frequency.setValueAtTime(520, when); lp.frequency.linearRampToValueAtTime(1500, when + Math.min(0.8, dur * 0.5 + 0.1));
      const lfo = addSource(bag, osc(ctx, 'sine', 0.24, when, end)); const lg = ctx.createGain(); lg.gain.value = 240; lfo.connect(lg); lg.connect(lp.frequency);
      [['sawtooth', -12, 0.32], ['sawtooth', 9, 0.29], ['square', 0, 0.1]].forEach(([type, cents, gain]) => {
        const oscNode = addSource(bag, osc(ctx, type, freq, when, end)); oscNode.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.42, 0.5, 0.72, Math.max(0.2, dur), 1.1);
        oscNode.connect(g); g.connect(lp);
      });
      lp.connect(out); out.gain.value = 0.36 + vel * 0.26;
    },
    jupiter_brass(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.12, dur) + 0.45;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 1300, 2.1);
      lp.frequency.setValueAtTime(700, when); lp.frequency.exponentialRampToValueAtTime(3200, when + Math.min(0.2, Math.max(0.05, dur * 0.4)));
      [['sawtooth', -7, 0.4], ['sawtooth', 7, 0.32], ['square', 0, 0.1]].forEach(([type, cents, gain]) => {
        const oscNode = addSource(bag, osc(ctx, type, freq, when, end)); oscNode.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.045, 0.18, 0.68, Math.max(0.08, dur), 0.28);
        oscNode.connect(g); g.connect(lp);
      });
      lp.connect(out); out.gain.value = 0.44 + vel * 0.3;
    },
    sh101_bass(when, dur, freq, vel, pan) {
      sawSquareVoice(when, dur, freq, vel, pan, { cutoff: 380, envStart: 1900, q: 5.5, saw: 0.48, square: 0.26, sub: 0.42, attack: 0.008, decay: 0.15, sustain: 0.42, release: 0.2, level: 0.62 });
    },
    sh101_lead(when, dur, freq, vel, pan) {
      sawSquareVoice(when, dur, freq, vel, pan, { cutoff: 1600, envStart: 3300, q: 3.2, saw: 0.4, square: 0.24, attack: 0.01, decay: 0.18, sustain: 0.62, release: 0.28, level: 0.5 });
    },
    juno_bass(when, dur, freq, vel, pan) {
      const ctx = A.ctx, bag = voiceBag(), end = when + Math.max(0.1, dur) + 0.32;
      const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      const lp = filt(ctx, 'lowpass', 500, 2.2);
      lp.frequency.setValueAtTime(900, when); lp.frequency.exponentialRampToValueAtTime(360, when + 0.26);
      [['sawtooth', 0, 0.44], ['square', 6, 0.18], ['sine', 0, 0.34]].forEach(([type, cents, gain]) => {
        const oscNode = addSource(bag, osc(ctx, type, freq, when, end)); oscNode.detune.value = cents;
        const g = ctx.createGain(); holdEnv(g.gain, when, gain, 0.008, 0.16, 0.54, Math.max(0.06, dur), 0.24);
        oscNode.connect(g); g.connect(lp);
      });
      lp.connect(out); out.gain.value = 0.58 + vel * 0.32;
    },
    tr808(when, dur, freq, vel, pan, drum, kitName) {
      const ctx = A.ctx, bag = voiceBag(); const out = ctx.createGain(); addGain(bag, out, A.master, pan);
      out.gain.value = clamp(0.44 + vel * 0.5, 0, 1);
      const kind = drum || 'tom';
      const kit = kitName || 'tr808';
      const kStart = kit === 'cr78' ? 108 : kit === 'tr606' ? 142 : kit === 'tr707' ? 135 : 155;
      const kEnd = kit === 'cr78' ? 56 : kit === 'tr606' ? 48 : kit === 'tr707' ? 52 : 44;
      const kDecay = kit === 'cr78' ? 0.23 : kit === 'tr606' ? 0.23 : kit === 'tr707' ? 0.28 : 0.32;
      const sDecay = kit === 'cr78' ? 0.11 : kit === 'tr606' ? 0.1 : kit === 'tr707' ? 0.24 : 0.16;
      const hDecay = kit === 'cr78' ? 0.07 : kit === 'tr606' ? 0.032 : kit === 'tr707' ? 0.045 : 0.06;
      if (kind === 'kick') {
        const o = addSource(bag, osc(ctx, 'sine', kStart, when, when + 0.42)); o.frequency.setValueAtTime(kStart, when); o.frequency.exponentialRampToValueAtTime(kEnd, when + 0.14);
        const g = ctx.createGain(); decayEnv(g.gain, when, 1.0, 0.002, kDecay); o.connect(g); g.connect(out);
      } else if (kind === 'snare') {
        const n = addSource(bag, ctx.createBufferSource()); n.buffer = getNoise(ctx); n.loop = true; n.start(when); n.stop(when + Math.max(0.2, sDecay + 0.1));
        const hp = filt(ctx, 'highpass', kit === 'tr707' ? 1100 : 1400, 0.7); const ng = ctx.createGain(); decayEnv(ng.gain, when, kit === 'tr606' ? 0.55 : 0.62, 0.002, sDecay); n.connect(hp); hp.connect(ng); ng.connect(out);
        const o = addSource(bag, osc(ctx, 'triangle', 185, when, when + 0.2)); const og = ctx.createGain(); decayEnv(og.gain, when, 0.45, 0.002, 0.1); o.connect(og); og.connect(out);
      } else if (kind === 'hat' || kind === 'openhat') {
        const n = addSource(bag, ctx.createBufferSource()); n.buffer = getNoise(ctx); n.loop = true; n.start(when); n.stop(when + (kind === 'openhat' ? 0.42 : 0.11));
        const hp = filt(ctx, 'highpass', kit === 'cr78' ? 6200 : 7200, 0.8); const g = ctx.createGain(); decayEnv(g.gain, when, kind === 'openhat' ? 0.32 : 0.26, 0.002, kind === 'openhat' ? 0.34 : hDecay); n.connect(hp); hp.connect(g); g.connect(out);
      } else if (kind === 'clap') {
        for (let i = 0; i < 4; i++) {
          const offset = i * 0.012;
          const n = addSource(bag, ctx.createBufferSource()); n.buffer = getNoise(ctx); n.loop = true; n.start(when + offset); n.stop(when + offset + 0.16);
          const bp = filt(ctx, 'bandpass', 1100, 1.2); const g = ctx.createGain(); decayEnv(g.gain, when + offset, i === 3 ? 0.5 : 0.26, 0.002, i === 3 ? 0.14 : 0.025); n.connect(bp); bp.connect(g); g.connect(out);
        }
      } else if (kind === 'tom') {
        const o = addSource(bag, osc(ctx, 'sine', 190, when, when + 0.36)); o.frequency.setValueAtTime(200, when); o.frequency.exponentialRampToValueAtTime(95, when + 0.16);
        const g = ctx.createGain(); decayEnv(g.gain, when, 0.75, 0.002, 0.24); o.connect(g); g.connect(out);
      } else if (kind === 'crash' || kind === 'ride') {
        const n = addSource(bag, ctx.createBufferSource()); n.buffer = getNoise(ctx); n.loop = true; n.start(when); n.stop(when + (kind === 'crash' ? 0.95 : 0.5));
        const hp = filt(ctx, 'highpass', kind === 'crash' ? 3800 : 5200, 0.7); const g = ctx.createGain(); decayEnv(g.gain, when, kind === 'crash' ? 0.28 : 0.17, 0.003, kind === 'crash' ? 0.8 : 0.36); n.connect(hp); hp.connect(g); g.connect(out);
      } else if (kind === 'rim') {
        const o = addSource(bag, osc(ctx, 'square', 1200, when, when + 0.06)); const g = ctx.createGain(); decayEnv(g.gain, when, 0.32, 0.001, 0.035); o.connect(g); g.connect(out);
      } else if (kind === 'cowbell') {
        [540, 800].forEach((f) => { const o = addSource(bag, osc(ctx, 'square', f, when, when + 0.22)); const g = ctx.createGain(); decayEnv(g.gain, when, 0.16, 0.002, 0.16); o.connect(g); g.connect(out); });
      } else if (kind === 'tamb') {
        const n = addSource(bag, ctx.createBufferSource()); n.buffer = getNoise(ctx); n.loop = true; n.start(when); n.stop(when + 0.16);
        const bp = filt(ctx, 'bandpass', 6200, 1.2); const g = ctx.createGain(); decayEnv(g.gain, when, 0.2, 0.002, 0.1); n.connect(bp); bp.connect(g); g.connect(out);
      } else {
        const o = addSource(bag, osc(ctx, 'sine', 160, when, when + 0.25)); const g = ctx.createGain(); decayEnv(g.gain, when, 0.5, 0.002, 0.18); o.connect(g); g.connect(out);
      }
    },
    cr78(when, dur, freq, vel, pan, drum) { Synth.tr808(when, dur, 440, vel, pan, drum, 'cr78'); },
    tr606(when, dur, freq, vel, pan, drum) { Synth.tr808(when, dur, 440, vel, pan, drum, 'tr606'); },
    tr707(when, dur, freq, vel, pan, drum) { Synth.tr808(when, dur, 440, vel, pan, drum, 'tr707'); },
  };
  function synthNote(track, note, when, dur, pan) {
    const preset = track.preset || 'jv_piano';
    const vel = clamp(note.velocity || 0.75, 0.05, 1);
    const presetInfo = PRESET_MAP[preset];
    const isDrumKit = presetInfo && presetInfo.family === 'drums';
    // Drum kit preset on a non-drum channel: treat midi as a drum note only if it maps.
    if (isDrumKit && DRUM_NOTES[Math.round(note.midi)]) {
      Synth.tr808(when, dur, 440, vel, pan, DRUM_NOTES[Math.round(note.midi)], preset); return;
    }
    if (track.isDrum) {
      const drum = DRUM_NOTES[Math.round(note.midi)] || 'tom';
      Synth.tr808(when, dur, 440, vel, pan, drum, isDrumKit ? preset : 'tr808'); return;
    }
    const freq = 440 * Math.pow(2, (note.midi - 69) / 12);
    const fn = Synth[preset] || Synth.jv_piano;
    fn(when, Math.max(0.05, dur), freq, vel, pan);
  }

  /* ======================================================================
     Standard MIDI File parser
     ====================================================================== */
  function parseMidiFile(buffer, fileName) {
    const u8 = new Uint8Array(buffer);
    if (u8.length < 14) throw new Error('不是有效的 MIDI 文件');
    let p = 0;
    function u16() { const v = (u8[p] << 8) | u8[p + 1]; p += 2; return v; }
    function u32() { const v = ((u8[p] << 24) | (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]) >>> 0; p += 4; return v; }
    function vlq() { let v = 0, b; do { b = u8[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; }
    function tag() { const s = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]); p += 4; return s; }
    if (tag() !== 'MThd') throw new Error('缺少 MThd 文件头');
    const hlen = u32();
    if (hlen < 6) throw new Error('MIDI 头长度异常');
    const fmt = u16();
    const ntrks = u16();
    const division = u16();
    p += Math.max(0, hlen - 6);
    if (division & 0x8000) throw new Error('暂不支持 SMPTE 时间码 MIDI');
    const ticksPerBeat = division || 480;
    const tracksRaw = [];
    const tempoEvents = [];
    let timeSig = '4/4';
    for (let ti = 0; ti < ntrks && p + 8 <= u8.length; ti++) {
      while (p + 8 <= u8.length && tag() !== 'MTrk') { const len = u32(); p += Math.min(len, u8.length - p); }
      if (p + 4 > u8.length) break;
      const trkLen = u32();
      const end = Math.min(u8.length, p + trkLen);
      let tick = 0, running = 0, name = '';
      const notes = [], programs = {}, channels = new Set();
      let active = {};
      while (p < end) {
        tick += vlq();
        if (p >= end) break;
        let status = u8[p++];
        if (status < 0x80) { p--; if (!running) break; status = running; } else { running = status; }
        if (status === 0xFF) {
          const type = u8[p++]; const len = vlq(); const start = p; p = Math.min(end, p + len);
          if (type === 0x51 && len >= 3) {
            const tempo = (u8[start] << 16) | (u8[start + 1] << 8) | u8[start + 2];
            if (tempo > 0) tempoEvents.push({ tick, tempo });
          } else if (type === 0x58 && len >= 2) {
            timeSig = `${u8[start]}/${Math.pow(2, u8[start + 1])}`;
          } else if (type === 0x03) {
            let s = ''; for (let i = start; i < Math.min(end, start + len); i++) s += String.fromCharCode(u8[i]);
            try { s = decodeURIComponent(escape(s)); } catch (_) {}
            name = s.replace(/\0/g, '').trim();
          } else if (type === 0x2F) { p = end; break; }
          continue;
        }
        if (status === 0xF0 || status === 0xF7) { const len = vlq(); p += len; running = 0; continue; }
        const type = status & 0xF0, ch = status & 0x0F;
        if (type === 0xC0 || type === 0xD0) {
          const d1 = u8[p++]; if (type === 0xC0) programs[ch] = d1;
          continue;
        }
        if (p + 2 > end) break;
        const d1 = u8[p++], d2 = u8[p++];
        if (type === 0x90 && d2 > 0) {
          const key = `${ch}:${d1}`;
          (active[key] || (active[key] = [])).push({ tick, vel: d2, ch });
        } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
          const key = `${ch}:${d1}`; const queue = active[key];
          if (queue && queue.length) {
            const n = queue.shift();
            notes.push({ tick: n.tick, endTick: tick, midi: d1, velocity: n.vel / 127, ch });
            if (!queue.length) delete active[key];
          }
        } else if (type === 0xB0 || type === 0xE0 || type === 0xA0) {
          // Control change / pitch bend / poly pressure: note timing only is used here.
        }
      }
      p = Math.max(p, end);
      // Close hanging notes at the end of the track.
      Object.entries(active).forEach(([key, queue]) => {
        const midi = Number(key.split(':')[1]);
        queue.forEach((n) => notes.push({ tick: n.tick, endTick: tick, midi, velocity: n.vel / 127, ch: n.ch }));
      });
      channels.forEach(() => {});
      if (notes.length) {
        notes.sort((a, b) => a.tick - b.tick);
        tracksRaw.push({ name, programs, notes });
      }
    }
    if (!tracksRaw.length) throw new Error('MIDI 中没有可播放的音符');
    tempoEvents.sort((a, b) => a.tick - b.tick);
    if (!tempoEvents.length || tempoEvents[0].tick > 0) tempoEvents.unshift({ tick: 0, tempo: 500000 });
    const initialTempo = tempoEvents[0].tempo || 500000;
    function tickToSec(tick) {
      let sec = 0, prevTick = 0, tempo = 500000;
      for (const ev of tempoEvents) {
        if (ev.tick >= tick) break;
        sec += ((ev.tick - prevTick) * tempo) / 1e6 / ticksPerBeat;
        prevTick = ev.tick; tempo = ev.tempo;
      }
      sec += ((tick - prevTick) * tempo) / 1e6 / ticksPerBeat;
      return sec;
    }
    let allNotes = [];
    const tracks = tracksRaw.map((tr, idx) => {
      const chCount = {};
      tr.notes.forEach((n) => { chCount[n.ch] = (chCount[n.ch] || 0) + 1; });
      const channel = Object.keys(chCount).sort((a, b) => chCount[b] - chCount[a])[0];
      const chNum = channel == null ? 0 : Number(channel);
      const isDrum = chNum === 9;
      const program = isDrum ? 0 : (tr.programs[chNum] != null ? tr.programs[chNum] : 0);
      const preset = autoPreset(program, isDrum);
      const notes = tr.notes.map((n) => {
        const start = tickToSec(n.tick), endT = Math.max(start + 0.04, tickToSec(n.endTick));
        return { midi: n.midi, start, end: endT, velocity: n.velocity, channel: n.ch };
      }).filter((n) => n.midi > 0 || isDrum);
      notes.forEach((n) => allNotes.push(n));
      return {
        name: tr.name || `轨道 ${idx + 1}`,
        channel: chNum,
        program,
        instrument: isDrum ? 'TR-808 Drum Kit' : (GM_NAMES[program] || `Program ${program}`),
        preset,
        isDrum,
        notes,
        role: 'track',
      };
    }).filter((t) => t.notes.length);
    if (allNotes.length > 4000) {
      allNotes.sort((a, b) => a.start - b.start);
      const cut = allNotes[4000].start;
      tracks.forEach((t) => { t.notes = t.notes.filter((n) => n.start < cut); });
      allNotes = allNotes.filter((n) => n.start < cut);
    }
    const finalTracks = tracks.filter((t) => t.notes.length);
    if (!finalTracks.length) throw new Error('MIDI 中没有可播放的音符');
    allNotes = [];
    finalTracks.forEach((t) => t.notes.forEach((n) => allNotes.push(n)));
    const duration = Math.max(1, ...allNotes.map((n) => n.end)) + 0.25;
    const keyInfo = detectKey(allNotes);
    let seenTempo = 0;
    tempoEvents.forEach((ev) => { if (ev.tempo) seenTempo++; });
    const bpm = Math.round(60e6 / initialTempo);
    const title = String(fileName || '导入的 MIDI').replace(/\.(mid|midi)$/i, '') || '导入的 MIDI';
    return {
      name: title,
      source: 'file',
      format: fmt,
      tempo: bpm,
      tempoLabel: seenTempo > 1 ? `≈${bpm}` : String(bpm),
      timeSignature: timeSig,
      key: keyInfo ? `${keyInfo.key} ${keyInfo.mode}` : '',
      keyRoot: keyInfo ? keyInfo.key : '',
      keyMode: keyInfo ? keyInfo.mode : '',
      duration,
      tracks: finalTracks,
      noteCount: allNotes.length,
      warning: allNotes.length >= 4000 ? '文件较大，已截取前 4000 个音符' : '',
      composition: null,
    };
  }

  function detectKey(notes) {
    if (!notes || !notes.length) return null;
    const hist = new Array(12).fill(0);
    notes.filter((n) => n.channel !== 9).forEach((n) => { hist[((Math.round(n.midi) % 12) + 12) % 12] += Math.max(0.05, (n.end || n.start + 0.1) - n.start); });
    if (!hist.some((v) => v > 0)) return null;
    const total = hist.reduce((a, b) => a + b, 0) || 1;
    const major = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
    const minor = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
    let best = { key: 'C', mode: 'major', score: -1 };
    for (let root = 0; root < 12; root++) {
      for (const [mode, prof] of [['major', major], ['minor', minor]]) {
        let score = 0;
        for (let i = 0; i < 12; i++) score += (hist[i] / total) * prof[(i - root + 12) % 12];
        if (score > best.score) best = { key: NOTE_NAMES[root], mode, score };
      }
    }
    return { key: best.key, mode: best.mode };
  }

  /* ======================================================================
     Generative arranger
     ====================================================================== */
  const STYLES = {
    citypop: {
      label: 'Citypop 城市流行', tempo: 108, mode: 'major', degrees: [0, 5, 1, 4], fourth: true, swing: 0.54, seventh: true, arp: true, drums: true,
      presets: { pad: 'jv_fantasia', keys: 'jv_epiano', arp: 'juno_poly', lead: 'jd_lead', bass: 'sc_bass', drums: 'tr808' },
      keysPattern: [[0, 1.1], [1.5, 0.8], [2.5, 0.9], [3, 0.55]], bassPattern: [[0, 0.7, 0], [0.75, 0.4, 7], [1.5, 0.65, 0], [2.25, 0.4, 7], [3, 0.55, 12]],
      leadPattern: [0, 0.75, 1.5, 2.25, 2.75, 3.5], leadRest: 0.12,
      drums: { kick: [0, 8, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], openhat: [14], clap: [12], ride: [] },
    },
    lofi: {
      label: 'Lo-fi 低保真', tempo: 82, mode: 'major', degrees: [1, 4, 0, 5], fourth: true, swing: 0.6, seventh: true, arp: false, drums: true,
      presets: { pad: 'jv_fantasia', keys: 'jv_epiano', arp: 'juno_poly', lead: 'sc_flute', bass: 'sc_bass', drums: 'tr808' },
      keysPattern: [[0, 1.6], [1.5, 1.3], [3, 0.8]], bassPattern: [[0, 1.2, 0], [1.5, 0.8, 7], [2.5, 0.9, 0], [3.25, 0.5, 7]],
      leadPattern: [0, 0.5, 1.5, 2.5, 3.25], leadRest: 0.28,
      drums: { kick: [0, 7, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], openhat: [], clap: [12], ride: [] },
    },
    synthwave: {
      label: 'Synthwave 合成器浪潮', tempo: 112, mode: 'minor', degrees: [0, 5, 2, 6], fourth: true, swing: 0.5, seventh: false, arp: true, drums: true,
      presets: { pad: 'jupiter_pad', keys: 'juno_poly', arp: 'juno_poly', lead: 'sh101_lead', bass: 'juno_bass', drums: 'tr707' },
      keysPattern: [[0, 1.9], [2, 1.8]], bassPattern: [[0, 0.42, 0], [0.5, 0.42, 0], [1, 0.42, 0], [1.5, 0.42, 12], [2, 0.42, 0], [2.5, 0.42, 0], [3, 0.42, 7], [3.5, 0.42, 0]],
      leadPattern: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], leadRest: 0.1,
      drums: { kick: [0, 4, 8, 12], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], openhat: [6, 14], clap: [4, 12], ride: [] },
    },
    orchestral: {
      label: 'Orchestral 管弦史诗', tempo: 92, mode: 'minor', degrees: [0, 5, 3, 4], fourth: false, swing: 0.5, seventh: false, arp: false, drums: true,
      presets: { pad: 'jv_strings', keys: 'jv_piano', arp: 'juno_poly', lead: 'sc_flute', bass: 'sc_bass', drums: 'tr808' },
      keysPattern: [[0, 2.4], [2.5, 1.2]], bassPattern: [[0, 1.7, 0], [2, 1.5, 7]],
      leadPattern: [0, 1.5, 2.5, 3], leadRest: 0.2,
      drums: { kick: [0, 8], snare: [], hat: [], openhat: [], clap: [], crash: [0], ride: [] },
    },
    ballad: {
      label: 'Ballad 抒情钢琴', tempo: 76, mode: 'major', degrees: [0, 2, 3, 4], fourth: true, swing: 0.5, seventh: true, arp: false, drums: true,
      presets: { pad: 'jv_strings', keys: 'jv_piano', arp: 'juno_poly', lead: 'sc_flute', bass: 'sc_bass', drums: 'tr808' },
      keysPattern: [[0, 1.2], [1, 0.9], [2, 1.2], [3, 0.9]], bassPattern: [[0, 1.8, 0], [2, 1.7, 7]],
      leadPattern: [0, 1, 2, 3], leadRest: 0.22,
      drums: { kick: [0, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], openhat: [], clap: [], ride: [] },
    },
    jazz: {
      label: 'Jazz 爵士', tempo: 96, mode: 'major', degrees: [1, 4, 0, 5], fourth: true, swing: 0.62, seventh: true, arp: false, drums: true,
      presets: { pad: 'jv_choir', keys: 'jv_epiano', arp: 'juno_poly', lead: 'sc_brass', bass: 'sc_bass', drums: 'tr808' },
      keysPattern: [[0, 0.9], [1.66, 0.7], [2.66, 0.8]], bassPattern: [[0, 0.85, 0], [1, 0.85, 4], [2, 0.85, 7], [3, 0.8, 4]],
      leadPattern: [0, 0.66, 1.33, 2, 2.66, 3.33], leadRest: 0.2,
      drums: { kick: [0, 6, 10], snare: [4, 12], hat: [], openhat: [], clap: [], ride: [0, 2, 4, 6, 8, 10, 12, 14] },
    },
    chiptune: {
      label: 'Chiptune 8-bit', tempo: 132, mode: 'major', degrees: [0, 3, 4, 0], fourth: false, swing: 0.5, seventh: false, arp: true, drums: true,
      presets: { pad: 'juno_poly', keys: 'sc_pluck', arp: 'sc_pluck', lead: 'juno_poly', bass: 'sc_bass', drums: 'tr808' },
      keysPattern: [[0, 0.8], [1, 0.8], [2, 0.8], [3, 0.8]], bassPattern: [[0, 0.42, 0], [0.5, 0.42, 0], [1, 0.42, 7], [1.5, 0.42, 7], [2, 0.42, 0], [2.5, 0.42, 0], [3, 0.42, 7], [3.5, 0.42, 7]],
      leadPattern: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], leadRest: 0.06,
      drums: { kick: [0, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], openhat: [], clap: [], ride: [] },
    },
    ambient: {
      label: 'Ambient 氛围', tempo: 68, mode: 'lydian', degrees: [0, 3, 5, 4], fourth: true, swing: 0.5, seventh: true, arp: false, drums: false,
      presets: { pad: 'jv_fantasia', keys: 'd50_bell', arp: 'juno_poly', lead: 'd50_bell', bass: 'sc_bass', drums: 'tr808' },
      keysPattern: [[0, 3.7]], bassPattern: [[0, 3.6, 0]],
      leadPattern: [0, 2, 3], leadRest: 0.35,
      drums: null,
    },
    funk: {
      label: 'Funk 放克', tempo: 108, mode: 'minor', degrees: [0, 3, 0, 4], fourth: false, swing: 0.56, seventh: true, arp: true, drums: true,
      presets: { pad: 'juno_pad', keys: 'jv_epiano', arp: 'juno_poly', lead: 'sc_brass', bass: 'sc_bass', drums: 'tr808' },
      keysPattern: [[0, 0.5], [0.75, 0.4], [1.5, 0.5], [2.25, 0.4], [3, 0.6]], bassPattern: [[0, 0.35, 0], [0.25, 0.3, 0], [0.75, 0.35, 7], [1.25, 0.3, 0], [1.5, 0.35, 12], [2, 0.35, 0], [2.5, 0.3, 7], [2.75, 0.35, 0], [3.5, 0.35, 7]],
      leadPattern: [0, 0.75, 1.25, 2, 2.75, 3.25], leadRest: 0.15,
      drums: { kick: [0, 3, 6, 10], snare: [4, 12], hat: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], openhat: [14], clap: [12], ride: [] },
    },
    rock: {
      label: 'Rock 摇滚', tempo: 126, mode: 'minor', degrees: [0, 3, 4, 3], fourth: false, swing: 0.5, seventh: false, arp: false, drums: true,
      presets: { pad: 'jupiter_pad', keys: 'jc120_muted', arp: 'juno_poly', lead: 'od_guitar', bass: 'sh101_bass', drums: 'tr606' },
      keysOctave: 1,
      keysPattern: [[0, 0.9], [1, 0.8], [2, 0.9], [3, 0.8]], bassPattern: [[0, 0.42, 0], [0.5, 0.42, 0], [1, 0.42, 7], [1.5, 0.42, 7], [2, 0.42, 0], [2.5, 0.42, 0], [3, 0.42, 7], [3.5, 0.42, 7]],
      leadPattern: [0, 1, 1.5, 2.5, 3], leadRest: 0.2,
      drums: { kick: [0, 6, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], openhat: [14], clap: [], ride: [] },
    },
    postpunk: {
      label: 'Post-Punk 后朋克', tempo: 136, mode: 'minor', degrees: [0, 5, 2, 6], fourth: false, swing: 0.5, seventh: false, arp: false, drums: true,
      presets: { pad: 'jupiter_pad', keys: 'jc120_chorus', arp: 'juno_poly', lead: 'od_guitar', bass: 'juno_bass', drums: 'tr606' },
      keysOctave: 1,
      // Jangly 8th-note chorus guitar, driving 8th-note bass and tight drum machine.
      keysPattern: [[0, 0.38], [0.5, 0.34], [1, 0.38], [1.5, 0.34], [2, 0.38], [2.5, 0.34], [3, 0.38], [3.5, 0.34]],
      bassPattern: [[0, 0.38, 0], [0.5, 0.34, 0], [1, 0.38, 0], [1.5, 0.34, 0], [2, 0.38, 0], [2.5, 0.34, 0], [3, 0.38, 7], [3.5, 0.34, 0]],
      leadPattern: [0, 1.5, 2, 2.5, 3.5], leadRest: 0.32,
      drums: { kick: [0, 8, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], openhat: [], clap: [], ride: [] },
    },
    electronic: {
      label: 'Electronic 电子', tempo: 124, mode: 'minor', degrees: [0, 5, 2, 6], fourth: true, swing: 0.5, seventh: false, arp: true, drums: true,
      presets: { pad: 'jupiter_pad', keys: 'juno_poly', arp: 'juno_poly', lead: 'jd_lead', bass: 'sh101_bass', drums: 'tr707' },
      keysPattern: [[0, 1.8], [2, 1.8]], bassPattern: [[0, 0.42, 0], [0.5, 0.3, 0], [1, 0.42, 0], [1.5, 0.42, 7], [2, 0.42, 0], [2.5, 0.3, 0], [3, 0.42, 0], [3.5, 0.42, 12]],
      leadPattern: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], leadRest: 0.12,
      drums: { kick: [0, 4, 8, 12], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], openhat: [2, 6, 10, 14], clap: [4, 12], ride: [] },
    },
    chinese: {
      label: '国风 / 五声音阶', tempo: 86, mode: 'major', degrees: [0, 3, 4, 0], fourth: false, swing: 0.5, seventh: false, arp: false, drums: false,
      presets: { pad: 'jv_strings', keys: 'sc_pluck', arp: 'juno_poly', lead: 'sc_flute', bass: 'sc_bass', drums: 'tr808' },
      keysPattern: [[0, 1.6], [2, 1.5]], bassPattern: [[0, 1.7, 0], [2, 1.6, 7]],
      leadPattern: [0, 0.75, 1.5, 2.25, 3], leadRest: 0.3,
      drums: null,
    },
  };
  const ROLE_ORDER = ['pad', 'keys', 'arp', 'lead', 'bass', 'drums'];

  function choosePalette(styleDef, spec, rng) {
    const def = Object.assign({}, styleDef.presets);
    const chosen = (Array.isArray(spec.instruments) ? spec.instruments : []).filter((id) => PRESET_MAP[id]);
    if (!chosen.length) return def;
    const melodic = chosen.filter((id) => PRESET_MAP[id].family !== 'drums' && PRESET_MAP[id].family !== 'bass');
    const bassics = chosen.filter((id) => PRESET_MAP[id].family === 'bass');
    const drumHit = chosen.find((id) => PRESET_MAP[id].family === 'drums');
    const out = Object.assign({}, def);
    if (drumHit) out.drums = drumHit;
    if (bassics.length) out.bass = bassics[0];
    if (melodic.length) {
      const pick = (families, fallback) => melodic.find((id) => families.includes(PRESET_MAP[id].family)) || fallback;
      out.pad = pick(['pad', 'strings', 'choir'], out.pad);
      out.keys = pick(['guitar', 'epiano', 'piano', 'pluck', 'poly', 'bell'], out.keys);
      out.lead = pick(['lead', 'guitar', 'poly', 'flute', 'brass', 'bell'], out.lead);
      out.arp = pick(['poly', 'pluck', 'bell'], out.arp);
      // When both a chorus/clean guitar and an overdriven guitar are requested,
      // use the clean one for rhythm chords and the overdriven one for lead.
      const guitars = melodic.filter((id) => PRESET_MAP[id].family === 'guitar');
      if (guitars.length) {
        const clean = guitars.find((id) => id === 'jc120_chorus' || id === 'jc120_muted');
        const leadG = guitars.find((id) => id === 'od_guitar');
        if (clean) out.keys = clean;
        if (leadG) out.lead = leadG;
        else if (clean && !out.lead) out.lead = clean;
      }
    }
    void rng;
    return out;
  }

  function composeSong(spec) {
    spec = spec || {};
    const styleKey = STYLES[spec.style] ? spec.style : 'citypop';
    const styleDef = STYLES[styleKey];
    const tempo = clamp(Number(spec.tempo) || styleDef.tempo, 40, 220);
    const keyRoot = ROOT_TO_PC[spec.key] != null ? spec.key : (styleDef.mode === 'minor' ? 'A' : 'C');
    const mode = SCALES[spec.mode] ? spec.mode : styleDef.mode;
    const bars = clamp(Number(spec.bars) || 8, 1, 32);
    const seed = Number.isFinite(Number(spec.seed)) ? (Number(spec.seed) >>> 0) : (hashString(`${styleKey}:${keyRoot}:${mode}:${bars}:${Date.now()}`) >>> 0);
    const rng = mulberry32(seed || 1);
    const rootPC = ROOT_TO_PC[keyRoot];
    const scale = SCALES[mode];
    const beatSec = 60 / tempo, barSec = beatSec * 4;
    const swing = styleDef.swing || 0.5;
    const palette = choosePalette(styleDef, spec, rng);
    const toSec = (beat) => {
      const whole = Math.floor(beat);
      const frac = beat - whole;
      const f = swing !== 0.5 && Math.abs(frac - 0.5) < 0.001 ? 0.5 + (swing - 0.5) * 0.5 : frac;
      return (whole + f) * beatSec;
    };
    const scaleMidi = (deg, octave) => {
      const base = rootPC + (octave + 1) * 12;
      const d = ((deg % 7) + 7) % 7;
      return base + 12 * Math.floor(deg / 7) + scale[d];
    };
    const chordDegrees = (bar) => {
      const idx = Math.floor(bar / (styleDef.chordBars || 1)) % styleDef.degrees.length;
      const d = styleDef.degrees[idx];
      return { deg: d, notes: [0, 2, 4, ...(styleDef.seventh ? [6] : [])].map((i) => scaleMidi(d + i, 3)) };
    };
    const chordRootMidi = (bar, octave) => {
      const idx = Math.floor(bar / (styleDef.chordBars || 1)) % styleDef.degrees.length;
      return scaleMidi(styleDef.degrees[idx], octave == null ? 2 : octave);
    };
    const tracks = [];
    const addTrack = (role, name, preset, notes, opts) => {
      if (!notes.length) return;
      const clean = notes.filter((n) => n.midi > 8 && n.midi < 120 && n.end > n.start + 0.02)
        .map((n) => ({ midi: Math.round(n.midi), start: Math.max(0, n.start), end: Math.max(n.start + 0.05, n.end), velocity: clamp(n.velocity || 0.65, 0.15, 1) }))
        .sort((a, b) => a.start - b.start);
      if (!clean.length) return;
      const isDrum = (PRESET_MAP[preset] && PRESET_MAP[preset].family === 'drums') || role === 'drums';
      tracks.push({
        name, role, preset, isDrum,
        instrument: isDrum ? (PRESET_MAP[preset] ? PRESET_MAP[preset].name : 'Drum Kit') : (GM_NAMES[PRESET_MAP[preset] ? PRESET_MAP[preset].gm : 0] || 'Synth'),
        channel: isDrum ? 9 : tracks.length, program: PRESET_MAP[preset] ? PRESET_MAP[preset].gm : 0,
        notes: clean, color: NOTE_COLORS[tracks.length % NOTE_COLORS.length],
        ...(opts || {}),
      });
    };

    // Pad: sustained chord bed
    if (styleDef.presets.pad) {
      const notes = [];
      for (let bar = 0; bar < bars; bar++) {
        const ch = chordDegrees(bar);
        ch.notes.forEach((m) => notes.push({ midi: m, start: toSec(bar * 4), end: toSec(bar * 4 + 3.88), velocity: 0.42 }));
      }
      addTrack('pad', '和声 Pad', palette.pad, notes);
    }
    // Keys: comping pattern
    if (styleDef.presets.keys && styleDef.keysPattern && styleDef.keysPattern.length) {
      const notes = [];
      for (let bar = 0; bar < bars; bar++) {
        const ch = chordDegrees(bar);
        styleDef.keysPattern.forEach(([beat, dur], pi) => {
          ch.notes.forEach((m, ni) => {
            if (ni === ch.notes.length - 1 && pi > 0 && rng() < 0.18) return;
            notes.push({ midi: m + (styleDef.keysOctave || 0) * 12, start: toSec(bar * 4 + beat), end: toSec(bar * 4 + beat + dur * (0.85 + rng() * 0.12)), velocity: 0.46 + rng() * 0.13 });
          });
        });
      }
      const keysIsGuitar = PRESET_MAP[palette.keys] && PRESET_MAP[palette.keys].family === 'guitar';
      addTrack('keys', keysIsGuitar ? '节奏吉他' : '和声键盘', palette.keys, notes);
    }
    // Arpeggio
    if (styleDef.arp && palette.arp) {
      const notes = [];
      for (let bar = 0; bar < bars; bar++) {
        const ch = chordDegrees(bar);
        const pool = ch.notes.concat(ch.notes.map((m) => m + 12));
        const step = styleDef.swing > 0.55 ? 0.5 : 0.25;
        const count = Math.round(4 / step);
        for (let i = 0; i < count; i++) {
          if (i % 8 === 5 && rng() < 0.3) continue;
          const m = pool[(i + (bar % 2 ? 1 : 0)) % pool.length];
          notes.push({ midi: m, start: toSec(bar * 4 + i * step), end: toSec(bar * 4 + i * step + step * 0.72), velocity: 0.36 + rng() * 0.12 });
        }
      }
      addTrack('arp', '琶音', palette.arp, notes);
    }
    // Bass
    if (styleDef.presets.bass && styleDef.bassPattern && styleDef.bassPattern.length) {
      const notes = [];
      for (let bar = 0; bar < bars; bar++) {
        const root = chordRootMidi(bar, 2);
        styleDef.bassPattern.forEach(([beat, dur, off]) => {
          const m = root + off;
          notes.push({ midi: m, start: toSec(bar * 4 + beat), end: toSec(bar * 4 + beat + dur), velocity: 0.68 + (Math.abs(beat % 1) < 0.01 ? 0.12 : 0) + rng() * 0.08 });
        });
      }
      addTrack('bass', '贝斯', palette.bass, notes);
    }
    // Lead melody
    if (styleDef.presets.lead && styleDef.leadPattern && styleDef.leadPattern.length) {
      const notes = [];
      const pat = styleDef.leadPattern;
      for (let bar = 0; bar < bars; bar++) {
        const ch = chordDegrees(bar);
        const chordTones = ch.notes.map((m) => m + 12);
        const scalePool = Array.from({ length: 11 }, (_, i) => scaleMidi(ch.deg + 4 + i - 5, 4));
        let last = null;
        pat.forEach((beat, pi) => {
          const isLastBar = bar === bars - 1;
          if (isLastBar && pi > 0 && pi < pat.length - 1 && rng() < 0.35) return;
          if (pi > 0 && rng() < styleDef.leadRest) return;
          const strong = Math.abs(beat % 1) < 0.01;
          let pool;
          if (pi === 0 || last == null) pool = chordTones;
          else if (strong) pool = chordTones.concat(scalePool.filter((m) => Math.abs(m - last) <= 7));
          else pool = scalePool.filter((m) => Math.abs(m - last) <= 5);
          if (!pool.length) pool = chordTones;
          let pick;
          if (isLastBar && pi === pat.length - 1) pick = chordTones[0] + 12;
          else {
            const near = pool.filter((m) => last == null || Math.abs(m - last) <= 4);
            pick = (near.length ? near : pool)[Math.floor(rng() * (near.length ? near.length : pool.length))];
            if (pick === last && rng() < 0.5) pick = pool[Math.floor(rng() * pool.length)];
          }
          const nextBeat = pi + 1 < pat.length ? pat[pi + 1] : 4;
          const dur = clamp((nextBeat - beat) * (0.72 + rng() * 0.2), 0.22, 1.7);
          notes.push({ midi: pick, start: toSec(bar * 4 + beat), end: toSec(bar * 4 + beat + dur), velocity: 0.58 + rng() * 0.14 });
          last = pick;
        });
      }
      const leadIsGuitar = PRESET_MAP[palette.lead] && PRESET_MAP[palette.lead].family === 'guitar';
      addTrack('lead', leadIsGuitar ? '主音吉他' : '主旋律', palette.lead, notes);
    }
    // Drums
    if (styleDef.drums && palette.drums) {
      const d = styleDef.drums;
      const notes = [];
      const stepToBeat = (s) => s * 0.25;
      const kit = { kick: 36, snare: 38, hat: 42, openhat: 46, clap: 39, crash: 49, ride: 51, tom: 45, rim: 37 };
      for (let bar = 0; bar < bars; bar++) {
        const fillBar = bar === bars - 1;
        Object.entries(d).forEach(([kind, steps]) => {
          (steps || []).forEach((step) => {
            const beat = stepToBeat(step);
            const midi = kind === 'tom' ? 45 + ((step + bar) % 4) * 2 : (kind === 'snare' && fillBar && step >= 8 ? 38 : kit[kind]);
            if (!midi) return;
            const dur = kind === 'hat' ? 0.08 : kind === 'openhat' ? 0.3 : kind === 'crash' ? 0.6 : 0.16;
            notes.push({ midi, start: toSec(bar * 4 + beat), end: toSec(bar * 4 + beat) + dur, velocity: (kind === 'kick' || kind === 'snare' ? 0.82 : 0.56) + rng() * 0.1 });
          });
        });
        if (fillBar) {
          [12, 13, 14, 15].forEach((step) => notes.push({ midi: 45 + (step % 3) * 2, start: toSec(bar * 4 + step * 0.25), end: toSec(bar * 4 + step * 0.25) + 0.14, velocity: 0.6 }));
        }
      }
      addTrack('drums', '鼓组', palette.drums, notes);
    }

    // Order tracks for readability: pad, keys, arp, bass, lead, drums
    const rank = { pad: 0, keys: 1, arp: 2, bass: 3, lead: 4, drums: 5 };
    tracks.sort((a, b) => (rank[a.role] ?? 9) - (rank[b.role] ?? 9));
    tracks.forEach((t, i) => { t.color = NOTE_COLORS[i % NOTE_COLORS.length]; });
    const duration = bars * barSec + 0.65;
    const usedPresets = [...new Set(tracks.map((t) => t.preset))];
    const title = (spec.title || '').trim() || `${styleDef.label} · ${keyRoot} ${MODE_LABELS[mode] || mode} · ${bars} 小节`;
    const allNotes = tracks.flatMap((t) => t.notes);
    return {
      name: title,
      source: 'compose',
      format: 1,
      tempo,
      tempoLabel: String(tempo),
      timeSignature: '4/4',
      key: `${keyRoot} ${MODE_LABELS[mode] || mode}`,
      keyRoot, keyMode: mode,
      duration,
      tracks,
      noteCount: allNotes.length,
      warning: '',
      style: styleKey,
      bars,
      instruments: usedPresets,
      composition: { style: styleKey, tempo, key: keyRoot, mode, bars, seed, title, progression: styleDef.degrees.slice() },
    };
  }

  /* ======================================================================
     SMF export
     ====================================================================== */
  function encodeVlq(value) {
    let v = Math.max(0, Math.floor(value)); const bytes = [v & 0x7f];
    v >>= 7;
    while (v > 0) { bytes.unshift((v & 0x7f) | 0x80); v >>= 7; }
    return bytes;
  }
  function buildMidiFile(song) {
    const ppq = 480;
    const tempo = clamp(Number(song.tempo) || 120, 40, 240);
    const usPerBeat = Math.round(60000000 / tempo);
    const beatToTick = (beat) => Math.max(0, Math.round(beat * ppq));
    const secToBeat = (sec) => (sec * tempo) / 60;
    const chunks = [];
    function trackBytes(events) {
      events.sort((a, b) => a.tick - b.tick || (a.order || 0) - (b.order || 0));
      const out = []; let last = 0;
      events.forEach((ev) => {
        out.push(...encodeVlq(Math.max(0, ev.tick - last)));
        out.push(...ev.data);
        last = Math.max(last, ev.tick);
      });
      return out;
    }
    // Tempo/time-signature track
    const metaEvents = [];
    const insertText = (text) => {
      const bytes = Array.from(new TextEncoder().encode(text));
      return [0xff, 0x03, ...encodeVlq(bytes.length), ...bytes];
    };
    metaEvents.push({ tick: 0, order: 0, data: insertText('Poji MIDI Studio') });
    metaEvents.push({ tick: 0, order: 1, data: [0xff, 0x51, 0x03, (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff] });
    metaEvents.push({ tick: 0, order: 2, data: [0xff, 0x58, 0x04, 4, 2, 24, 8] });
    metaEvents.push({ tick: 0, order: 9, data: [0xff, 0x2f, 0x00] });
    chunks.push(trackBytes(metaEvents));
    song.tracks.forEach((tr) => {
      const events = [];
      const nameBytes = Array.from(new TextEncoder().encode(String(tr.name || 'Track')));
      events.push({ tick: 0, order: 0, data: [0xff, 0x03, ...encodeVlq(nameBytes.length), ...nameBytes] });
      const isDrum = tr.isDrum || (PRESET_MAP[tr.preset] && PRESET_MAP[tr.preset].family === 'drums');
      const channel = isDrum ? 9 : (Number.isFinite(tr.channel) && tr.channel < 16 ? tr.channel : 0);
      if (!isDrum) {
        const program = PRESET_MAP[tr.preset] ? PRESET_MAP[tr.preset].gm : (tr.program || 0);
        events.push({ tick: 0, order: 1, data: [0xc0 | channel, clamp(program, 0, 127)] });
      }
      tr.notes.forEach((n) => {
        const start = beatToTick(secToBeat(n.start));
        const end = Math.max(start + 10, beatToTick(secToBeat(n.end)));
        const vel = clamp(Math.round((n.velocity || 0.75) * 127), 1, 127);
        events.push({ tick: start, order: 4, data: [0x90 | channel, clamp(Math.round(n.midi), 0, 127), vel] });
        events.push({ tick: end, order: 3, data: [0x80 | channel, clamp(Math.round(n.midi), 0, 127), 0] });
      });
      events.push({ tick: Math.max(0, ...events.map((e) => e.tick)) + ppq, order: 9, data: [0xff, 0x2f, 0x00] });
      chunks.push(trackBytes(events));
    });
    const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, chunks.length, (ppq >> 8) & 0xff, ppq & 0xff];
    const bytes = [...header];
    chunks.forEach((chunk) => {
      const len = chunk.length;
      bytes.push(0x4d, 0x54, 0x72, 0x6b, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff, ...chunk);
    });
    return new Uint8Array(bytes);
  }
  function downloadMidi(song) {
    const bytes = buildMidiFile(song);
    const blob = new Blob([bytes], { type: 'audio/midi' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safe = String(song.name || 'poji-midi').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'poji-midi';
    a.href = url; a.download = `${safe}.mid`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return bytes;
  }

  /* ======================================================================
     Player / UI
     ====================================================================== */
  const S = { song: null, playing: false, position: 0, startCtx: 0, startPos: 0, timer: null, raf: null, loop: false, style: 'citypop', preset: 'jv_fantasia', status: '导入 .mid，或让角色编一段。', error: '', pendingPlay: false };
  const STORE_SONG = 'poji.midi.song.v1';
  const STORE_PREFS = 'poji.midi.prefs.v1';
  let uiBound = false;
  const $id = (id) => document.getElementById(id);
  function saveLocal() {
    try {
      if (S.song) {
        const raw = JSON.stringify(S.song);
        if (raw.length <= 700000) localStorage.setItem(STORE_SONG, raw);
      }
      localStorage.setItem(STORE_PREFS, JSON.stringify({ style: S.style, preset: S.preset }));
    } catch (_) { /* private mode / quota */ }
  }
  function restoreLocal() {
    try {
      const prefs = JSON.parse(localStorage.getItem(STORE_PREFS) || '{}');
      if (prefs.style && STYLES[prefs.style]) S.style = prefs.style;
      if (prefs.preset && PRESET_MAP[prefs.preset]) S.preset = prefs.preset;
      const raw = localStorage.getItem(STORE_SONG);
      if (raw) {
        const song = JSON.parse(raw);
        if (song && Array.isArray(song.tracks) && song.tracks.length && Number(song.duration) > 0) {
          S.song = song;
          S.position = 0;
          S.status = '已恢复上次曲目 · 点击播放（音色全部在本机合成）';
        }
      }
    } catch (_) { /* ignore corrupt local cache */ }
  }
  function toastSafe(msg, type) { try { if (typeof window.toast === 'function') window.toast(msg, type); } catch (_) {} }

  /* Browsers only allow Web Audio to start after a user gesture. Unlock on the
   * first pointer/key interaction anywhere, so a later role-triggered compose
   * can still auto-play instead of silently staying suspended. */
  function unlockAudio() {
    let ctx;
    try { ctx = ensureAudio(); } catch (_) { return; }
    if (!ctx || ctx.state === 'running') {
      if (S.pendingPlay && S.song && !S.playing) { S.pendingPlay = false; S.error = ''; play(); }
      return;
    }
    try {
      const resumed = ctx.resume();
      if (resumed && resumed.then) resumed.then(() => {
        if (S.pendingPlay && S.song && !S.playing) { S.pendingPlay = false; S.error = ''; play(); }
      }).catch(() => {});
    } catch (_) {}
  }
  function installAudioUnlock() {
    const unlock = () => unlockAudio();
    if (window.__pojiMidiUnlockInstalled) return;
    window.__pojiMidiUnlockInstalled = true;
    document.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    document.addEventListener('touchstart', unlock, { capture: true, passive: true });
    document.addEventListener('keydown', unlock, { capture: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) unlockAudio(); });
  }

  function updateTransport() {
    const song = S.song;
    const playBtn = $id('midiPlayButton');
    if (playBtn) {
      playBtn.innerHTML = `<svg class="icon"><use href="#i-${S.playing ? 'pause' : 'play'}"/></svg>`;
      playBtn.setAttribute('aria-label', S.playing ? '暂停' : '播放');
      playBtn.classList.toggle('is-playing', S.playing);
      playBtn.classList.toggle('is-gated', !S.playing && !!S.pendingPlay);
    }
    const total = song ? song.duration : 0;
    const pos = song ? clamp(S.position, 0, total) : 0;
    const seek = $id('midiSeek');
    if (seek && document.activeElement !== seek) seek.value = String(total > 0 ? Math.round((pos / total) * 1000) : 0);
    const time = $id('midiTime');
    if (time) time.textContent = `${fmtTime(pos)} / ${fmtTime(total)}`;
    const stopBtn = $id('midiStopButton');
    if (stopBtn) stopBtn.disabled = !song;
    const exportBtn = $id('midiExportButton');
    if (exportBtn) exportBtn.disabled = !song;
    const status = $id('midiStatus');
    if (status) status.textContent = S.error || S.status;
  }
  function updateMeta() {
    const song = S.song;
    const title = $id('midiTitle'), meta = $id('midiMeta'), empty = $id('midiEmpty'), canvas = $id('midiRoll');
    if (!title) return;
    if (!song) {
      title.textContent = '未载入 MIDI';
      if (meta) meta.textContent = '导入 .mid 或让角色编曲';
      if (empty) empty.hidden = false;
      if (canvas) canvas.hidden = true;
      return;
    }
    title.textContent = song.name || '未命名 MIDI';
    if (meta) meta.textContent = `${song.source === 'compose' ? '角色编曲' : 'MIDI 文件'} · ${song.tempoLabel || song.tempo} BPM · ${song.timeSignature || '4/4'} · ${song.key || '调性未检测'} · ${song.duration.toFixed(1)}s · ${song.noteCount} 音符${song.warning ? ' · ' + song.warning : ''}`;
    if (empty) empty.hidden = true;
    if (canvas) canvas.hidden = false;
  }
  function presetOptions(track) {
    const list = track.isDrum ? DRUM_PRESETS : MELODIC_PRESETS;
    return list.map((p) => `<option value="${p.id}" ${p.id === track.preset ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  }
  function renderTracks() {
    const wrap = $id('midiTracks');
    if (!wrap) return;
    const song = S.song;
    if (!song || !song.tracks.length) { wrap.innerHTML = '<div class="midi-empty">暂无轨道</div>'; return; }
    wrap.innerHTML = song.tracks.map((tr, i) => `<div class="midi-track-row" data-midi-track-row="${i}">
      <span class="midi-track-dot" style="background:${tr.color || NOTE_COLORS[i % NOTE_COLORS.length]}"></span>
      <span class="midi-track-name" title="${esc(tr.instrument || '')}">${esc(tr.name || '轨道 ' + (i + 1))}</span>
      <span class="midi-track-meta">${(tr.notes || []).length} 音符${tr.isDrum ? ' · 鼓' : ''}</span>
      <select data-midi-track-preset="${i}" aria-label="${esc(tr.name || '轨道')} 音色">${presetOptions(tr)}</select>
    </div>`).join('');
    wrap.querySelectorAll('[data-midi-track-preset]').forEach((sel) => sel.addEventListener('change', () => {
      const tr = S.song && S.song.tracks[Number(sel.dataset.midiTrackPreset)];
      if (!tr) return;
      tr.preset = sel.value; tr.isDrum = !!(PRESET_MAP[tr.preset] && PRESET_MAP[tr.preset].family === 'drums');
      if (S.playing) { const was = S.position; pausePlayback(); S.position = was; play(); }
      drawRoll();
    }));
  }
  function renderAll() {
    updateMeta(); renderTracks(); updateTransport(); drawRoll();
    const styleSel = $id('midiStyleSelect'), presetSel = $id('midiPresetSelect');
    if (styleSel && styleSel.value !== S.style) styleSel.value = S.style;
    if (presetSel && presetSel.value !== S.preset) presetSel.value = S.preset;
  }

  function setSong(song, opts) {
    stopPlayback(); S.song = song || null; S.position = 0; S.error = ''; S.status = song ? (opts && opts.status ? opts.status : '准备就绪') : '导入 .mid，或让角色编一段。';
    if (song && song.tracks && song.tracks.length) {
      const lead = song.tracks.find((t) => t.role === 'lead') || song.tracks.find((t) => !t.isDrum) || song.tracks[0];
      if (lead && lead.preset) S.preset = lead.preset;
      if (song.style) S.style = song.style;
    }
    saveLocal();
    renderAll();
  }

  function drawRoll() {
    const canvas = $id('midiRoll'); if (!canvas) return;
    const song = S.song;
    if (!song || !song.tracks.length) return;
    const host = canvas.parentElement;
    const w = Math.max(240, host ? host.clientWidth : 500), h = Math.max(120, host ? host.clientHeight : 180);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const bg = ctx.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#152833'); bg.addColorStop(1, '#0c1820');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    const notes = [];
    song.tracks.forEach((tr, ti) => (tr.notes || []).forEach((n) => notes.push({ ...n, color: tr.color || NOTE_COLORS[ti % NOTE_COLORS.length], drum: tr.isDrum })));
    if (!notes.length) return;
    let minM = Math.min(...notes.map((n) => n.midi)), maxM = Math.max(...notes.map((n) => n.midi));
    minM = Math.max(12, Math.floor(minM / 12) * 12 - 2); maxM = Math.min(120, Math.ceil((maxM + 1) / 12) * 12 + 2);
    if (maxM - minM < 18) { const mid = (minM + maxM) / 2; minM = mid - 9; maxM = mid + 9; }
    const padX = 10, padY = 8, plotW = w - padX * 2, plotH = h - padY * 2;
    const xOf = (sec) => padX + (sec / song.duration) * plotW;
    const yOf = (m) => padY + (1 - (m - minM) / (maxM - minM)) * plotH;
    // bar lines
    ctx.strokeStyle = 'rgba(160, 210, 225, .13)'; ctx.lineWidth = 1;
    const barCount = Math.max(1, Math.round(song.duration / (60 / song.tempo * 4)));
    for (let b = 0; b <= barCount; b++) { const x = padX + (b / barCount) * plotW; ctx.beginPath(); ctx.moveTo(x, padY); ctx.lineTo(x, h - padY); ctx.stroke(); }
    ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].forEach((name, pc) => {
      for (let m = minM; m <= maxM; m++) {
        if (((m % 12) + 12) % 12 !== pc) continue;
        if (name === 'C') { ctx.strokeStyle = 'rgba(160,210,225,.18)'; ctx.beginPath(); ctx.moveTo(padX, yOf(m)); ctx.lineTo(w - padX, yOf(m)); ctx.stroke(); }
      }
    });
    notes.forEach((n) => {
      const x = xOf(n.start), y = yOf(n.midi), nw = Math.max(1.5, xOf(n.end) - x), nh = Math.max(2, Math.min(7, plotH / Math.max(10, maxM - minM) * 0.8));
      ctx.fillStyle = n.color; ctx.globalAlpha = clamp(0.42 + (n.velocity || 0.6) * 0.5, 0.3, 0.95);
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y - nh / 2, nw, nh, 2) : ctx.rect(x, y - nh / 2, nw, nh); ctx.fill();
      if (n.drum) { ctx.globalAlpha = 0.8; ctx.beginPath(); ctx.arc(x + 1.5, y, 1.6, 0, Math.PI * 2); ctx.fill(); }
    });
    ctx.globalAlpha = 1;
    if (song.duration > 0 && S.position > 0) {
      const x = xOf(clamp(S.position, 0, song.duration));
      ctx.strokeStyle = '#f6d78a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, padY); ctx.lineTo(x, h - padY); ctx.stroke();
    }
  }

  function scheduleFrom(position) {
    const ctx = ensureAudio(); const song = S.song; if (!song) return;
    stopVoices();
    const when0 = ctx.currentTime + 0.09;
    const tracks = song.tracks || [];
    tracks.forEach((tr, ti) => {
      const pan = tracks.length > 1 ? clamp((ti / (tracks.length - 1) - 0.5) * 0.55, -0.35, 0.35) : 0;
      (tr.notes || []).forEach((n) => {
        if (n.end <= position + 0.01) return;
        const start = Math.max(n.start, position);
        const dur = Math.max(0.04, n.end - start);
        const when = when0 + Math.max(0, start - position);
        try { synthNote(tr, n, when, dur, pan); } catch (err) { console.warn('midi note failed', err); }
      });
    });
  }
  function tick() {
    if (!S.playing || !S.song || !A.ctx) return;
    const elapsed = Math.max(0, A.ctx.currentTime - S.startCtx);
    S.position = S.startPos + elapsed;
    if (S.position >= S.song.duration) {
      if (S.loop) { S.position = 0; S.startPos = 0; S.startCtx = A.ctx.currentTime + 0.09; scheduleFrom(0); }
      else { stopPlayback(); S.position = 0; S.status = '播放结束'; updateTransport(); drawRoll(); return; }
    }
    updateTransport(); drawRoll();
  }
  async function play() {
    if (!S.song) { toastSafe('还没有 MIDI：先导入 .mid，或让角色编一段'); return false; }
    let ctx;
    try {
      ctx = ensureAudio();
      if (ctx.state !== 'running') await ctx.resume();
    } catch (e) { /* fall through to the gate below */ }
    if (!ctx || ctx.state !== 'running') {
      S.pendingPlay = true;
      S.error = '浏览器暂时不允许自动播放：点一下页面任意处或“播放”按钮即可出声';
      updateTransport();
      return false;
    }
    S.pendingPlay = false;
    S.error = '';
    const from = S.position >= S.song.duration - 0.08 ? 0 : clamp(S.position, 0, S.song.duration);
    scheduleFrom(from);
    S.startCtx = ctx.currentTime + 0.09; S.startPos = from; S.position = from; S.playing = true; S.status = '播放中';
    clearInterval(S.timer); S.timer = setInterval(tick, 120);
    updateTransport(); drawRoll();
    return true;
  }
  function pausePlayback() {
    if (!S.playing) return;
    if (A.ctx) { S.position = clamp(S.startPos + Math.max(0, A.ctx.currentTime - S.startCtx), 0, S.song.duration); stopVoices(); }
    S.playing = false; S.pendingPlay = false; S.status = '已暂停'; clearInterval(S.timer); S.timer = null; updateTransport(); drawRoll();
  }
  function stopPlayback() {
    if (A.ctx) stopVoices();
    S.playing = false; S.pendingPlay = false; S.position = 0; S.status = S.song ? '已停止' : S.status; clearInterval(S.timer); S.timer = null; updateTransport(); drawRoll();
  }
  function stop() { stopPlayback(); }
  function seek(position) {
    if (!S.song) return;
    const was = S.playing; pausePlayback();
    S.position = clamp(Number(position) || 0, 0, S.song.duration);
    if (was) play(); else { updateTransport(); drawRoll(); }
  }

  async function composeFromSpec(spec, opts) {
    try {
      const song = composeSong(spec || {});
      setSong(song, { status: '编曲完成' });
      const shouldPlay = !opts || opts.autoplay !== false;
      if (shouldPlay) { const ok = await play(); if (!ok) S.status = '编曲完成 · 点击播放'; updateTransport(); }
      return song;
    } catch (err) {
      S.error = '编曲失败：' + (err && err.message ? err.message : err);
      updateTransport(); toastSafe(S.error, 'error');
      return null;
    }
  }
  function loadDemo() {
    S.style = 'citypop'; S.preset = 'jv_fantasia';
    return composeFromSpec({ style: 'citypop', tempo: 108, key: 'C', mode: 'major', bars: 8, instruments: ['jv_fantasia', 'jv_epiano', 'jd_lead', 'sc_bass', 'tr808'] }, { autoplay: true });
  }
  function setLeadPreset(id) {
    if (!PRESET_MAP[id] || id === 'tr808') return false;
    S.preset = id;
    const presetSel = $id('midiPresetSelect'); if (presetSel) presetSel.value = id;
    if (S.song) {
      const lead = S.song.tracks.find((t) => t.role === 'lead') || S.song.tracks.find((t) => !t.isDrum);
      if (lead) { lead.preset = id; renderTracks(); drawRoll(); if (S.playing) { const was = S.position; pausePlayback(); S.position = was; play(); } }
    }
    saveLocal();
    return true;
  }

  async function auditionPreset() {
    const sel = $id('midiPresetSelect');
    const preset = sel ? sel.value : S.preset;
    const info = PRESET_MAP[preset] || PRESET_MAP.jv_fantasia;
    let ctx;
    try { ctx = ensureAudio(); if (ctx.state !== 'running') await ctx.resume(); } catch (_) {}
    if (!ctx || ctx.state !== 'running') {
      S.error = '浏览器暂时不允许自动播放：再点一下“试听音色”或页面任意处即可';
      S.pendingPlay = false; updateTransport(); return;
    }
    S.error = ''; S.pendingPlay = false;
    if (S.playing) pausePlayback();
    stopVoices();
    const when = ctx.currentTime + 0.12;
    if (info.family === 'drums') {
      [36, 38, 42, 42, 38, 36, 46, 42].forEach((m, i) => synthNote({ preset, isDrum: true }, { midi: m, velocity: 0.58 }, when + i * 0.18, 0.16, 0));
    } else {
      [60, 64, 67, 72, 67, 64].forEach((m, i) => synthNote({ preset, isDrum: false }, { midi: m, velocity: 0.52 }, when + i * 0.22, 0.85, 0));
    }
    S.status = `试听音色：${info.name}（本机合成）`;
    updateTransport();
  }

  async function importFile(file) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toastSafe('MIDI 文件请控制在 2MB 以内', 'error'); return; }
    try {
      const buffer = await file.arrayBuffer();
      const song = parseMidiFile(buffer, file.name);
      setSong(song, { status: '已读取 MIDI 信息' });
      S.error = '';
      toastSafe(`已读取 ${song.tracks.length} 个轨道 / ${song.noteCount} 个音符`);
    } catch (err) {
      S.error = '读取 MIDI 失败：' + (err && err.message ? err.message : err);
      updateTransport(); toastSafe(S.error, 'error');
    }
  }
  function sendToCharacter() {
    const input = $id('midiPromptInput');
    const prompt = (input && input.value.trim()) || '编一段 8 小节 citypop，110 BPM，C 大调，用罗兰 JV-1080 和 TR-808 音色';
    const composer = $id('composerInput');
    if (!composer || composer.disabled) { toastSafe('角色正在回复中，稍后再试', 'error'); return; }
    composer.value = `请用 MIDI 小组件帮我编曲：${prompt}`;
    composer.dispatchEvent(new Event('input', { bubbles: true }));
    composer.focus();
    if (typeof window.sendMessage === 'function') {
      toastSafe('已把编曲指令发给角色…');
      window.sendMessage();
    } else {
      toastSafe('已填入对话输入框，请按 Enter 发送');
    }
  }

  function applyAction(action) {
    const kind = String(action && action.action || '');
    if (kind === 'play') return play();
    if (kind === 'pause') { pausePlayback(); return true; }
    if (kind === 'stop') { stopPlayback(); return true; }
    if (kind === 'seek') { seek(Number(action.position) || 0); return true; }
    if (kind === 'set_preset') { return setLeadPreset(String(action.preset || '')); }
    if (kind === 'compose') {
      return composeFromSpec({
        style: action.style, tempo: action.tempo, key: action.key, mode: action.mode, bars: action.bars,
        instruments: action.instruments, title: action.title, seed: action.seed,
      }, { autoplay: true });
    }
    return false;
  }
  function getState() {
    const song = S.song;
    if (!song) return { loaded: false, playing: false, name: '', source: '', error: S.error || '' };
    const comp = song.composition || null;
    return {
      loaded: true, playing: !!S.playing, name: song.name, source: song.source,
      tempo: song.tempo, timeSignature: song.timeSignature, key: song.key, duration: Math.round(song.duration),
      noteCount: song.noteCount, trackCount: song.tracks.length,
      tracks: song.tracks.slice(0, 8).map((t) => ({ name: t.name, preset: t.preset, presetName: PRESET_MAP[t.preset] ? PRESET_MAP[t.preset].name : t.preset, instrument: t.instrument, notes: t.notes.length, isDrum: !!t.isDrum, role: t.role || 'track' })),
      instruments: song.instruments || [...new Set(song.tracks.map((t) => t.preset))],
      style: song.style || '', bars: song.bars || 0,
      composition: comp ? { style: comp.style, tempo: comp.tempo, key: comp.key, mode: comp.mode, bars: comp.bars, title: comp.title } : null,
      position: Math.round(S.position * 10) / 10,
      error: S.error || '',
    };
  }

  function bindUI() {
    if (uiBound) return; uiBound = true;
    const styleSel = $id('midiStyleSelect');
    if (styleSel) styleSel.innerHTML = Object.entries(STYLES).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('');
    const presetSel = $id('midiPresetSelect');
    if (presetSel) presetSel.innerHTML = MELODIC_PRESETS.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    if (styleSel) styleSel.value = S.style;
    if (presetSel) presetSel.value = S.preset;
    styleSel?.addEventListener('change', () => { S.style = styleSel.value; saveLocal(); });
    presetSel?.addEventListener('change', () => { S.preset = presetSel.value; saveLocal(); });
    $id('midiImportButton')?.addEventListener('click', () => $id('midiFileInput')?.click());
    $id('midiFileInput')?.addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) importFile(f); e.target.value = ''; });
    $id('midiDemoButton')?.addEventListener('click', () => { loadDemo(); });
    $id('midiExportButton')?.addEventListener('click', () => { if (S.song) { downloadMidi(S.song); toastSafe('MIDI 已导出'); } });
    $id('midiPlayButton')?.addEventListener('click', () => { if (S.playing) pausePlayback(); else play(); });
    $id('midiStopButton')?.addEventListener('click', () => stopPlayback());
    $id('midiSeek')?.addEventListener('input', (e) => {
      if (!S.song) return;
      const p = (Number(e.target.value) / 1000) * S.song.duration;
      if (S.playing) { pausePlayback(); S.position = p; play(); } else { S.position = p; updateTransport(); drawRoll(); }
    });
    $id('midiVolume')?.addEventListener('input', (e) => { setVolume(Number(e.target.value) / 100); });
    $id('midiLoop')?.addEventListener('change', (e) => { S.loop = !!e.target.checked; });
    $id('midiQuickComposeButton')?.addEventListener('click', () => {
      const style = styleSel ? styleSel.value : 'citypop';
      const preset = presetSel ? presetSel.value : 'jv_fantasia';
      const def = STYLES[style] || STYLES.citypop;
      const instruments = [preset];
      if (preset !== 'tr808') instruments.push(def.presets.drums || 'tr808');
      composeFromSpec({ style, instruments, bars: 8 }, { autoplay: true });
    });
    $id('midiPromptButton')?.addEventListener('click', sendToCharacter);
    $id('midiPromptInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendToCharacter(); } });
    $id('midiAuditionButton')?.addEventListener('click', () => { auditionPreset(); });
    window.addEventListener('resize', () => { if (S.song) drawRoll(); });
    renderAll();
  }
  function init() { restoreLocal(); bindUI(); installAudioUnlock(); }
  function refresh() { drawRoll(); updateTransport(); }
  function getAudioState() {
    return {
      supported: !!(window.AudioContext || window.webkitAudioContext),
      state: A.ctx ? A.ctx.state : 'not-created',
      volume: A.volume,
      pendingPlay: !!S.pendingPlay,
      playing: !!S.playing,
    };
  }

  window.PojiMidi = {
    init, refresh, getState, getAudioState, applyAction, stop, play, pause: pausePlayback, compose: composeFromSpec,
    loadDemo, importFile, download: () => S.song && downloadMidi(S.song),
    buildMidiFile: (song) => buildMidiFile(song || S.song),
    parseMidiFile, composeSong, _audio: A, _state: S,
  };
})();

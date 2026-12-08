"use strict";

const patterns = {
  QUARTER: [0],
  EIGHTH: [0, 6],
  TRIPLET: [0, 4, 8],
  SIXTEENTH: [0, 3, 6, 9],
  SWING: [0, 8],
  OFFBEAT: [6],
};
const storageKey = "hakusen-metronome-v1";
const indicatorCount = 6;
const defaults = { bpm: 120, meter: "4/4", pattern: "QUARTER", accent: true, volume: 70 };
const byId = (id) => document.getElementById(id);
const meters = [...byId("meters").querySelectorAll("button")];
const accents = [...byId("accents").querySelectorAll("button")];
const bpmDisplay = byId("bpm-display");
const bpmInput = byId("bpm-input");
const tempoRange = byId("tempo-range");
const volumeRange = byId("volume");
const play = byId("play");
const beats = byId("beats");
const audioStatus = byId("audio-status");

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!saved) return { ...defaults };
    return {
      bpm: Number.isInteger(saved.bpm) && saved.bpm >= 20 && saved.bpm <= 300 ? saved.bpm : defaults.bpm,
      meter: meters.some((button) => button.dataset.meter === saved.meter) ? saved.meter : defaults.meter,
      pattern: Object.hasOwn(patterns, saved.pattern) ? saved.pattern : defaults.pattern,
      accent: typeof saved.accent === "boolean" ? saved.accent : defaults.accent,
      volume: Number.isInteger(saved.volume) && saved.volume >= 0 && saved.volume <= 100 ? saved.volume : defaults.volume,
    };
  } catch {
    return { ...defaults };
  }
}

const settings = loadSettings();
const patternButtons = Object.entries(patterns).map(([name, offsets]) => {
  const button = document.createElement("button");
  button.type = "button";
  const dots = offsets.map((tick) => {
    const radius = tick === 0 ? 4.2 : 2.8;
    return `<circle cx="${7 + tick * 4.25}" cy="8" r="${radius}"/>`;
  }).join("");
  button.innerHTML = `<svg viewBox="0 0 64 16" fill="currentColor" aria-hidden="true"><path d="M7 8H58" stroke="currentColor" stroke-opacity=".26"/>${dots}</svg><span>${name}</span>`;
  button.addEventListener("click", () => update("pattern", name));
  byId("patterns").append(button);
  return button;
});

function meterInfo() {
  const [count, denominator] = settings.meter.split("/").map(Number);
  return { count, beatTicks: denominator === 8 ? 6 : 12 };
}

function drawTempo() {
  tempoRange.value = settings.bpm;
  const digits = String(settings.bpm);
  bpmDisplay.setAttribute("aria-label", settings.bpm + " BPM、クリックして編集");
  bpmDisplay.innerHTML = [...digits].map((digit, index) => {
    const position = index === 0 && digits.length === 2 ? ' class="first-two"' : "";
    return `<svg${position} viewBox="0 0 360 400" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="${digitPaths[digit]}"/></svg>`;
  }).join("");
}

function showBeat(beatPosition, hasEndpointClick = false) {
  const { count } = meterInfo();
  const absoluteBeat = Math.floor(beatPosition);
  const progress = beatPosition - absoluteBeat;
  const fromLeft = absoluteBeat % 2 === 0;
  // Round toward the departure side so the destination lights only at the next beat.
  const steps = Math.min(indicatorCount - 2, Math.floor(progress * (indicatorCount - 1)));
  const position = fromLeft ? steps : indicatorCount - 1 - steps;
  const atEndpoint = position === 0 || position === indicatorCount - 1;
  const barStart = Math.max(0, absoluteBeat - absoluteBeat % count);
  const accentIndex = barStart % 2 === 0 ? 0 : indicatorCount - 1;

  for (const [index, dot] of [...beats.children].entries()) {
    const active = beatPosition >= 0 && index === position && (!atEndpoint || hasEndpointClick);
    dot.classList.toggle("active", active);
    dot.classList.toggle("accent-dot", settings.accent && index === accentIndex);
  }
}

function drawMeter() {
  for (const button of meters) button.setAttribute("aria-pressed", button.dataset.meter === settings.meter);
  for (const button of accents) button.setAttribute("aria-pressed", button.dataset.accent === String(settings.accent));
  beats.setAttribute("aria-label", settings.meter + "の拍インジケーター");
  const leftCount = indicatorCount / 2;
  beats.replaceChildren(...Array.from({ length: indicatorCount }, (_, index) => {
    const dot = document.createElement("span");
    dot.style.gridColumn = index < leftCount ? 5 - leftCount + index : 6 + index - leftCount;
    return dot;
  }));
  showBeat(-1);
}

function drawPattern() {
  for (const button of patternButtons) button.setAttribute("aria-pressed", button.textContent === settings.pattern);
}

function update(key, value) {
  if (settings[key] === value) return;
  const now = audio?.currentTime;
  const retime = playing && key !== "volume";
  if (retime) cancelVoices(now);
  if (retime && key === "bpm" && now >= anchorTime) {
    anchorTick = tickAt(now);
    anchorTime = now;
  }

  settings[key] = value;
  try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { /* Storage may be unavailable. */ }
  if (key === "bpm") drawTempo();
  if (key === "meter" || key === "accent") drawMeter();
  if (key === "pattern") drawPattern();
  if (key === "volume" && master) master.gain.setTargetAtTime(value / 100, now, 0.012);
  if (retime) {
    const firstFutureTick = Math.max(0, Math.ceil(tickAt(now)));
    nextTick = firstFutureTick;
    schedule();
  }
}

function setBpm(value) {
  if (Number.isFinite(value)) update("bpm", Math.max(20, Math.min(300, Math.round(value))));
}

bpmDisplay.addEventListener("click", () => {
  bpmInput.value = settings.bpm;
  bpmDisplay.dataset.editing = "";
  bpmInput.hidden = false;
  bpmInput.focus();
  bpmInput.select();
});

function finishEdit(commit, focusDisplay) {
  if (bpmInput.hidden) return;
  const value = bpmInput.valueAsNumber;
  bpmInput.hidden = true;
  delete bpmDisplay.dataset.editing;
  if (commit) setBpm(value);
  if (focusDisplay) bpmDisplay.focus();
}
bpmInput.addEventListener("blur", () => finishEdit(true, false));
bpmInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== "Escape") return;
  event.preventDefault();
  finishEdit(event.key === "Enter", true);
});

for (const button of document.querySelectorAll("[data-step]")) {
  const step = () => setBpm(settings.bpm + Number(button.dataset.step));
  let holdDelay;
  let repeat;
  let held = false;
  function endHold() {
    clearTimeout(holdDelay);
    clearInterval(repeat);
  }
  button.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    held = false;
    button.setPointerCapture(event.pointerId);
    holdDelay = setTimeout(() => {
      held = true;
      step();
      repeat = setInterval(step, 70);
    }, 340);
  });
  for (const eventName of ["pointerup", "pointercancel", "lostpointercapture"]) {
    button.addEventListener(eventName, endHold);
  }
  button.addEventListener("click", (event) => {
    if (!held || event.detail === 0) step();
    held = false;
  });
}

let taps = [];
byId("tap").addEventListener("click", () => {
  const now = performance.now();
  const sinceLast = now - taps.at(-1);
  if (sinceLast > 3100) taps = [];
  if (sinceLast < 150) return;
  taps.push(now);
  if (taps.length > 5) taps.shift();
  if (taps.length > 1) setBpm(60000 * (taps.length - 1) / (now - taps[0]));
});
tempoRange.addEventListener("input", () => setBpm(tempoRange.valueAsNumber));
volumeRange.addEventListener("input", () => update("volume", volumeRange.valueAsNumber));
for (const button of meters) button.addEventListener("click", () => update("meter", button.dataset.meter));
for (const button of accents) button.addEventListener("click", () => update("accent", button.dataset.accent === "true"));

let audio;
let master;
let playing = false;
let preparing = false;
let anchorTime = 0;
let anchorTick = 0;
let nextTick = 0;
let scheduler;
let frame;
const voices = new Set();
const lookahead = 0.12;
const tone = {
  accent: { hz: 1670, level: 0.42, duration: 0.035 },
  beat: { hz: 1120, level: 0.27, duration: 0.029 },
  subdivision: { hz: 780, level: 0.15, duration: 0.022 },
};

// Twelve ticks per quarter note represent halves, thirds and fourths exactly.
const secondsPerTick = () => 5 / settings.bpm;
const tickAt = (time) => anchorTick + (time - anchorTime) / secondsPerTick();
const timeAt = (tick) => anchorTime + (tick - anchorTick) * secondsPerTick();

function clickAt(time, sound) {
  const oscillator = audio.createOscillator();
  const envelope = audio.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = sound.hz;
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(sound.level, time + 0.002);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + sound.duration);
  oscillator.connect(envelope).connect(master);
  const voice = { oscillator, time };
  voices.add(voice);
  oscillator.onended = () => {
    voices.delete(voice);
    oscillator.disconnect();
    envelope.disconnect();
  };
  oscillator.start(time);
  oscillator.stop(time + sound.duration);
}

function cancelVoices(now, includePlaying = false) {
  for (const voice of voices) {
    if (!includePlaying && voice.time <= now) continue;
    voice.oscillator.stop(now);
    voices.delete(voice);
  }
}

function schedule() {
  const now = audio.currentTime;
  const { count, beatTicks } = meterInfo();
  const barTicks = count * beatTicks;
  const offsets = patterns[settings.pattern];
  nextTick = Math.max(nextTick, Math.ceil(tickAt(now)));
  while (timeAt(nextTick) < now + lookahead) {
    if (offsets.includes(nextTick % 12)) {
      let sound = tone.subdivision;
      if (settings.accent && nextTick % barTicks === 0) sound = tone.accent;
      else if (nextTick % 12 === 0) sound = tone.beat;
      clickAt(timeAt(nextTick), sound);
    }
    nextTick++;
  }
}

function animateBeats() {
  // Match the clock at the output device where the browser exposes it.
  const stamp = audio.getOutputTimestamp?.();
  const heardTime = stamp?.performanceTime > 0
    ? Math.min(audio.currentTime, stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000)
    : audio.currentTime - (audio.baseLatency || 0) - (audio.outputLatency || 0);
  const { beatTicks } = meterInfo();
  const offsets = patterns[settings.pattern];
  const firstClick = offsets[0];
  const beatPosition = (tickAt(heardTime) - firstClick) / beatTicks;
  const endpointTick = Math.floor(beatPosition) * beatTicks + firstClick;
  showBeat(beatPosition, offsets.includes(endpointTick % 12));
  frame = requestAnimationFrame(animateBeats);
}

function setPlaying(value) {
  playing = value;
  play.setAttribute("aria-pressed", String(value));
  play.setAttribute("aria-label", value ? "停止" : "再生");
}

async function togglePlay() {
  if (preparing) return;
  if (playing) {
    setPlaying(false);
    clearInterval(scheduler);
    cancelAnimationFrame(frame);
    cancelVoices(audio.currentTime, true);
    showBeat(-1);
    return;
  }

  preparing = true;
  audioStatus.hidden = true;
  try {
    if (!audio || audio.state === "closed") {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      audio = new AudioContext();
      master = audio.createGain();
      master.connect(audio.destination);
    }
    await audio.resume();
    master.gain.setValueAtTime(settings.volume / 100, audio.currentTime);
    anchorTime = audio.currentTime + 0.045;
    anchorTick = 0;
    nextTick = 0;
    setPlaying(true);
    schedule();
    scheduler = setInterval(schedule, 25);
    animateBeats();
  } catch {
    if (playing) {
      clearInterval(scheduler);
      cancelAnimationFrame(frame);
      cancelVoices(audio.currentTime, true);
      showBeat(-1);
    }
    setPlaying(false);
    audioStatus.textContent = "音声を開始できませんでした。再生ボタンで再試行できます。";
    audioStatus.hidden = false;
  } finally {
    preparing = false;
  }
}

play.addEventListener("click", togglePlay);
document.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  const interactive = event.target.closest?.("input, textarea, select, [contenteditable]");
  if (interactive) return;
  if (event.code === "Space" && !event.target.closest?.("button, a")) {
    event.preventDefault();
    if (!event.repeat) togglePlay();
  } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    event.preventDefault();
    setBpm(settings.bpm + (event.key === "ArrowUp" ? 1 : -1));
  }
});

drawTempo();
drawMeter();
drawPattern();
volumeRange.value = settings.volume;

"use strict";

// Matches the recordings and listening windows from the original PianoPoet demo.
const AUDIO_ROOT = new URL("./audio/", document.baseURI).href;
const PREVIEW_LENGTH = 30;
const PERFORMANCES = [
  ["01_Bach", "J. S. Bach", 0, 10],
  ["02_Haydn", "J. Haydn", 20, 30],
  ["03_Beethoven", "Beethoven", 22, 30],
  ["04_Schubert", "F. Schubert", 10, 20],
  ["05_Brahms", "J. Brahms", 13, 23],
  ["06_Liszt", "F. Liszt", 18, 28],
  ["07_Chopin", "F. Chopin", 15, 29],
  ["08_Debussy", "C. Debussy", 24, 30],
  ["09_Rachmaninoff", "S. Rachmaninoff", 12.5, 22.5],
  ["10_Mendelssohn", "F. Mendelssohn", 19, 29],
].map(([file, title, start, end]) => ({ file, title, excerpt: [start, end] }));

const HISTORICAL_RECORDINGS = [
  ["4_OUsU-TtS4", "Rachmaninov"],
  ["nHqfnoWUmLs", "Chopin"],
  ["u-VgyjLS3ok", "Chopin"],
  ["VK2uTtuI84w", "Scriabin"],
].map(([file, title]) => ({ file, title }));

const ORIGINAL_RECORDING = { name: "Original recording", folder: "rendering/GT" };

const RENDERERS = [
  { name: "PianoPoet", folder: "rendering/unified-7-2-2-temp1.05" },
  ORIGINAL_RECORDING,
  { name: "U-MuST", folder: "rendering/UMusT" },
  { name: "M2A", folder: "rendering/M2A" },
  { name: "MIDI-VALLE", folder: "rendering/MIDIVALLE" },
  { name: "P-MUSE", folder: "rendering/PMUSE" },
  { name: "FluidSynth", folder: "rendering/FluidSynth" },
];

const CODECS = [
  { name: "PianoPoet DAC + semantic distillation", folder: "codec/PianoPoetDAC-SemanticDistill" },
  ORIGINAL_RECORDING,
  { name: "PianoPoet DAC without distillation", folder: "codec/PianoPoetDAC-NoDistill" },
  { name: "DAC", folder: "codec/DAC" },
  { name: "EnCodec", folder: "codec/EnCodec" },
  { name: "MIDI-VALLE EnCodec", folder: "codec/MIDIVALLE-EnCodec" },
  { name: "SpectroStream", folder: "codec/SpectroStream" },
  { name: "U-MuST DAC", folder: "codec/umust-dac" },
];

const RESTORERS = [
  { name: "PianoPoet", folder: "restoration/pianopoet", detail: "48 kHz stereo" },
  { name: "Moliner denoiser + BABE-2", folder: "restoration/babe2", detail: "22.05 kHz mono", suffix: "_denoised_babe2_bwe" },
];

function formatTime(seconds) {
  const wholeSeconds = Math.floor(seconds);
  const minutes = Math.floor(wholeSeconds / 60);
  const remainder = String(wholeSeconds % 60).padStart(2, "0");
  return `${minutes}:${remainder}`;
}

function formatBoundary(seconds) {
  const [whole, fraction] = String(seconds).split(".");
  return fraction ? `${formatTime(Number(whole))}.${fraction}` : formatTime(seconds);
}

class AudioComparison {
  constructor(root, performances, methods) {
    this.performances = performances;
    this.method = methods[0];

    const inputs = root.querySelector("[data-inputs]");
    const template = document.querySelector("#comparison-template");
    root.append(template.content.cloneNode(true));
    this.previous = root.querySelector("[data-previous]");
    this.next = root.querySelector("[data-next]");
    this.performanceName = root.querySelector("[data-performance]");
    this.playButton = root.querySelector("[data-play]");
    this.seek = root.querySelector("[data-seek]");
    this.timestamp = root.querySelector("[data-time]");
    this.range = root.querySelector("[data-range]");
    this.original = root.querySelector("[data-original]");
    this.audio = root.querySelector("audio:not([controls])");
    this.status = root.querySelector("[data-status]");

    if (inputs) {
      root.querySelector(".transport").before(inputs);
      root.querySelector("[data-range-option]").hidden = true;
    }

    const choices = root.querySelector("[data-methods]");
    const isAB = root.dataset.layout === "ab";
    this.methodButtons = methods.map((method, index) => {
      const button = document.createElement("button");
      button.type = "button";
      if (isAB) {
        const letter = document.createElement("span");
        letter.className = "version-letter";
        letter.textContent = ["A", "B"][index];
        button.append(letter);
      }
      const label = document.createElement("span");
      label.textContent = method.name;
      if (method.detail) {
        const detail = document.createElement("span");
        detail.className = "method-detail";
        detail.textContent = method.detail;
        label.append(" ", detail);
      }
      button.append(label);
      button.addEventListener("click", () => this.selectMethod(method));
      choices.append(button);
      return { button, method };
    });

    this.previous.addEventListener("click", () => this.selectPerformance(this.index - 1));
    this.next.addEventListener("click", () => this.selectPerformance(this.index + 1));
    this.range.addEventListener("change", () => this.resetPlayback());
    this.playButton.addEventListener("click", () => {
      if (this.audio.paused) {
        this.play();
      } else {
        this.capturePosition();
        this.request = null;
        this.audio.pause();
      }
    });
    this.seek.addEventListener("input", () => {
      this.setPosition(Number(this.seek.value));
      if (this.audio.hasAttribute("src")) {
        this.audio.currentTime = this.position;
      }
    });
    this.audio.addEventListener("play", () => this.updateControls());
    this.audio.addEventListener("pause", () => this.updateControls());
    this.audio.addEventListener("ended", () => this.rewind());
    this.audio.addEventListener("timeupdate", () => {
      if (this.audio.paused || this.audio.seeking) return;
      if (this.audio.currentTime >= this.end) {
        this.rewind();
      } else {
        this.setPosition(this.audio.currentTime);
      }
    });

    this.selectPerformance(0);
  }

  selectPerformance(index) {
    this.index = index;
    this.performance = this.performances[index];
    this.previous.disabled = index === 0;
    this.next.disabled = index === this.performances.length - 1;
    const count = document.createElement("span");
    count.className = "example-count";
    count.textContent = `Example ${index + 1} of ${this.performances.length}`;
    this.performanceName.replaceChildren(this.performance.title, count);
    if (this.original) {
      this.original.href = `https://www.youtube.com/watch?v=${this.performance.file}&t=0s`;
    }
    this.range.value = "excerpt";
    this.resetPlayback();
  }

  resetPlayback() {
    this.audio.pause();
    this.request = null;
    this.audio.removeAttribute("src");
    this.audio.load();
    [this.start, this.end] = this.range.value === "excerpt" && this.performance.excerpt
      ? this.performance.excerpt
      : [0, PREVIEW_LENGTH];
    this.seek.min = this.start;
    this.seek.max = this.end;
    this.setPosition(this.start);
    this.status.textContent = "";
    this.updateControls();
  }

  setPosition(position) {
    this.position = Math.max(this.start, Math.min(this.end, position));
    this.seek.value = this.position;
    const time = formatTime(this.position);
    const end = formatBoundary(this.end);
    this.seek.setAttribute("aria-valuetext", `${time} of ${end}`);
    this.timestamp.textContent = `${time} · ${formatBoundary(this.start)}–${end}`;
  }

  rewind() {
    this.audio.pause();
    this.setPosition(this.start);
    this.audio.currentTime = this.start;
  }

  updateControls() {
    const action = this.audio.paused ? "Play" : "Pause";
    this.playButton.textContent = action;
    this.playButton.setAttribute("aria-label", `${action} ${this.method.name}`);
    for (const { button, method } of this.methodButtons) {
      button.setAttribute("aria-pressed", String(method === this.method));
    }
  }

  capturePosition() {
    if (!this.audio.seeking && this.audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      this.setPosition(this.audio.currentTime);
    }
  }

  selectMethod(method) {
    if (method === this.method) return;
    this.method = method;
    this.request = null;
    this.status.textContent = "";
    if (!this.audio.paused) {
      this.capturePosition();
      this.play();
    }
    this.updateControls();
  }

  async play() {
    const { audio, method } = this;
    const request = Symbol();
    this.request = request;
    this.status.textContent = "";
    const source = `${AUDIO_ROOT}${method.folder}/${this.performance.file}${method.suffix ?? ""}.mp3`;
    if (audio.src !== source || audio.error) audio.src = source;
    if (this.position >= this.end) this.setPosition(this.start);
    audio.currentTime = this.position;

    try {
      await audio.play();
    } catch (error) {
      if (this.request === request && error.name !== "AbortError") {
        this.status.textContent = `Could not play ${method.name}. Try again.`;
        this.updateControls();
      }
    }
  }
}

// Keep native prompt players and comparisons from playing over one another.
let playingAudio;
document.addEventListener("play", (event) => {
  if (!(event.target instanceof HTMLAudioElement)) return;
  if (playingAudio && playingAudio !== event.target) playingAudio.pause();
  playingAudio = event.target;
}, true);

new AudioComparison(document.querySelector("#rendering-demo"), PERFORMANCES, RENDERERS);
new AudioComparison(document.querySelector("#codec-demo"), PERFORMANCES, CODECS);
new AudioComparison(document.querySelector("#restoration-demo"), HISTORICAL_RECORDINGS, RESTORERS);

const copyCitation = document.querySelector("#copy-citation");
const citationText = document.querySelector("#citation-text");
const citationStatus = document.querySelector("#citation-status");
copyCitation.addEventListener("click", async () => {
  citationStatus.textContent = "";
  try {
    await navigator.clipboard.writeText(citationText.textContent);
    citationStatus.textContent = "Citation copied.";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(citationText);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    citationStatus.textContent = "Citation selected. Press Ctrl+C or ⌘C to copy.";
  }
});
copyCitation.hidden = false;

import { SR, decodeTo16k, encodeWav, framePitch, mfcc, similarity, toneProfile, voiceEcho, watermark } from "./dsp.js";
import { createOrb } from "./orb.js";

const $ = (s) => document.querySelector(s);
const local = ["localhost", "127.0.0.1"].includes(location.hostname);
const DETECTOR_URL = local ? "http://localhost:5002" : "https://detecte-conaudio.vercel.app";
let DETECTOR_API_URL = "http://localhost:8001/analyze";
const MAX_SECONDS = 20, MIN_CLONE_SECONDS = 4;

const orb = createOrb($("#orb"));
const state = {
  voice: null,     // enregistrement micro (seule référence autorisée pour le clonage)
  reference: null, // référence de comparaison MFCC (micro ou fichier)
  output: null,
  recording: null,
  busy: false,
  online: false,
};
let audioCtx = null, playing = null;

function log(msg, cls = "") {
  const line = document.createElement("div");
  line.className = cls;
  const time = document.createElement("time"), text = document.createElement("span");
  time.textContent = new Date().toLocaleTimeString("fr-FR");
  text.textContent = msg;
  line.append(time, text);
  $("#logs").append(line);
  $("#logs").scrollTop = $("#logs").scrollHeight;
}
function say(big, sub) { $("#big").textContent = big; $("#sub").textContent = sub; }

const code = String(1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000));
$("#phrase").textContent = `« J'autorise ConAudio à imiter ma voix pour cette démonstration, code ${code.split("").join(" ")}. »`;

function refresh() {
  const ok = $("#consent").checked;
  $("#mic").disabled = !ok || state.busy;
  $("#echo").disabled = !ok || !state.voice || state.busy || !!state.recording;
  $("#clone").disabled = !ok || !state.voice || state.voice.length < MIN_CLONE_SECONDS * SR || state.busy || !!state.recording;
  $("#synth").disabled = state.busy || !!state.recording;
  for (const id of ["play", "download", "send"]) $("#" + id).disabled = !state.output || state.busy || !!state.recording;
  $("#clone").title = !state.voice ? "Enregistrez d'abord votre voix" : "";
}

/* ---------- Dessins ---------- */
function drawWave(id, data, color) {
  const cv = $(id), g = cv.getContext("2d"), W = cv.width, H = cv.height;
  g.clearRect(0, 0, W, H);
  if (!data) return;
  const step = Math.max(1, Math.floor(data.length / (W / 4)));
  const peaks = Array.from({ length: W / 4 }, (_, x) => {
    let m = 0;
    for (let i = x * step; i < (x + 1) * step; i++) m = Math.max(m, Math.abs(data[i] || 0));
    return m;
  });
  const top = Math.max(0.02, ...peaks);
  const start = performance.now(), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tick = (now) => {
    const p = still ? 1 : Math.min(1, (now - start) / 700);
    g.clearRect(0, 0, W, H);
    g.fillStyle = color;
    for (let x = 0; x < peaks.length * p; x++) {
      const h = Math.max(2, (peaks[x] / top) * (H - 8));
      g.fillRect(x * 4, (H - h) / 2, 2.4, h);
    }
    if (p < 1) requestAnimationFrame(tick);
  };
  tick(start);
}

function drawContour(points) {
  const cv = $("#contour"), g = cv.getContext("2d"), W = cv.width, H = cv.height;
  g.clearRect(0, 0, W, H);
  g.strokeStyle = "rgba(255,120,138,.18)";
  for (let y = 26; y < H; y += 26) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  const span = Math.max(150, points.length);
  g.fillStyle = "#ffbe46";
  points.forEach((f, i) => { if (f) g.fillRect((i / span) * W, H - Math.min(1, (f - 60) / 300) * (H - 8) - 4, 5, 4); });
}

/* ---------- Lecture ---------- */
function stopAudio() { if (playing) { playing.onended = null; playing.stop(); playing = null; } $("#play").textContent = "Écouter"; orb.set("idle"); }
async function play(data) {
  stopAudio();
  audioCtx ??= new AudioContext();
  await audioCtx.resume();
  const buf = audioCtx.createBuffer(1, data.length, SR);
  buf.getChannelData(0).set(data);
  const src = audioCtx.createBufferSource(), an = audioCtx.createAnalyser();
  an.fftSize = 256;
  src.buffer = buf; src.connect(an); an.connect(audioCtx.destination);
  playing = src;
  orb.set("speaking", an);
  $("#play").textContent = "Arrêter";
  say("Écoutez", "Voix synthétique en lecture");
  src.onended = () => { playing = null; $("#play").textContent = "Écouter"; orb.set("idle"); say("Prêt", "Parlez à nouveau ou envoyez au Détecteur"); };
  src.start();
}

function setReference(data, name) {
  state.reference = data;
  // La reference chargee (fichier ou micro) sert aussi de voix pour le clonage
  if (!state.voice || data.length > state.voice.length) state.voice = data;
  drawWave("#waveRef", data, "#fff0ed");
  log(`Référence : ${name} (${(data.length / SR).toFixed(2)} s)`, "ok");
  showProximity();
}
function showProximity() {
  if (!state.reference || !state.output) { $("#pct").textContent = "—"; $("#arc").style.strokeDashoffset = 100; return; }
  const sim = similarity(mfcc(state.reference), mfcc(state.output)) * 100;
  $("#arc").style.strokeDashoffset = 100 - sim;
  const t0 = performance.now();
  const count = (now) => {
    const p = Math.min(1, (now - t0) / 1000);
    $("#pct").textContent = (sim * (1 - (1 - p) ** 3)).toFixed(1) + "%";
    if (p < 1) requestAnimationFrame(count);
  };
  requestAnimationFrame(count);
  log(`Proximité MFCC : ${sim.toFixed(1)} % (indicateur de timbre, pas une preuve d'identité)`);
}
function setOutput(data, source) {
  state.output = data;
  $("#source").textContent = source;
  drawWave("#waveOut", data, "#ff3d57");
  showProximity();
}

/* ---------- Écoute au micro ---------- */
async function startRecording() {
  stopAudio();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
  } catch {
    say("Micro bloqué", "Autorisez le micro dans le navigateur");
    log("Accès au micro refusé ou aucun micro détecté. Autorisez-le puis réessayez.", "err");
    return;
  }
  audioCtx ??= new AudioContext();
  await audioCtx.resume();
  const source = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.55;
  source.connect(analyser);
  const recorder = new MediaRecorder(stream), chunks = [];
  const rec = { recorder, spoke: false, quietSince: 0, started: performance.now(), contour: [] };
  state.recording = rec;
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = async () => {
    clearInterval(rec.timer);
    stream.getTracks().forEach((t) => t.stop());
    source.disconnect();
    state.recording = null;
    $("#mic").classList.remove("rec");
    $("#mic span").textContent = "Parler";
    await onRecorded(new Blob(chunks, { type: recorder.mimeType }), rec.spoke);
  };
  recorder.start();
  orb.set("listening", analyser);
  $("#mic").classList.add("rec");
  $("#mic span").textContent = "Terminer";
  log("Écoute en cours…");

  const time = new Float32Array(analyser.fftSize);
  rec.timer = setInterval(() => {
    analyser.getFloatTimeDomainData(time);
    // Ramène la fenêtre à 16 kHz pour estimer la hauteur en direct
    const ratio = audioCtx.sampleRate / SR, small = new Float32Array(Math.floor(time.length / ratio));
    for (let i = 0; i < small.length; i++) small[i] = time[Math.floor(i * ratio)];
    let e = 0;
    for (const v of time) e += v * v;
    const level = Math.sqrt(e / time.length), f0 = framePitch(small, 0, Math.min(400, small.length - 260));
    const now = performance.now(), secs = (now - rec.started) / 1000;
    if (level > 0.025) { rec.spoke = true; rec.quietSince = 0; }
    else if (!rec.quietSince) rec.quietSince = now;
    rec.contour.push(f0);
    drawContour(rec.contour);
    say(f0 ? `${f0.toFixed(0)} Hz` : "J'écoute", `${secs.toFixed(1)} s sur ${MAX_SECONDS}`);
    const done = rec.spoke && secs > MIN_CLONE_SECONDS && rec.quietSince && now - rec.quietSince > 2000;
    if ((done || secs >= MAX_SECONDS) && recorder.state === "recording") recorder.stop();
  }, 60);
  refresh();
}

async function onRecorded(blob, spoke) {
  orb.set("working");
  say("Analyse", "Extraction de votre ton");
  try {
    const data = await decodeTo16k(await blob.arrayBuffer(), MAX_SECONDS);
    if (!spoke || data.length < SR) throw new Error("Je n'ai pas entendu assez de parole. Parlez plus près du micro, au moins 4 secondes.");
    state.voice = data;
    const p = toneProfile(data);
    $("#pMed").textContent = p.median ? p.median.toFixed(0) : "—";
    $("#pRange").textContent = p.median ? `${p.low.toFixed(0)}–${p.high.toFixed(0)}` : "—";
    $("#pLevel").textContent = p.level.toFixed(0);
    $("#pSpeech").textContent = (p.speech * 100).toFixed(0);
    setReference(data, "votre voix (micro)");
    if (data.length < MIN_CLONE_SECONDS * SR) log(`Pour le clonage, enregistrez au moins ${MIN_CLONE_SECONDS} s.`, "warn");
    await makeEcho();
  } catch (e) {
    orb.set("idle");
    say("Réessayez", "Aucune voix exploitable");
    log(e.message, "err");
  }
  refresh();
}

async function makeEcho() {
  state.busy = true; refresh(); stopAudio();
  orb.set("working");
  say("J'imite", "Reconstruction de votre voix");
  await new Promise((r) => setTimeout(r, 450));
  const semitones = +$("#pitch").value, speed = +$("#speed").value;
  const t = performance.now();
  const echo = watermark(voiceEcho(state.voice, { semitones, speed }));
  log(`Écho synthétique (vocodeur LPC) en ${(performance.now() - t).toFixed(0)} ms`, "ok");
  setOutput(echo, "écho de votre voix");
  state.busy = false; refresh();
  await play(echo);
}

/* ---------- Nouveau texte ---------- */
async function cloneVoice() {
  const text = $("#text").value.trim();
  if (!text) return log("Écrivez d'abord un message.", "err");
  state.busy = true; refresh(); stopAudio();
  orb.set("working");
  say("Clonage", "Peut prendre une minute sur CPU");
  log("Envoi au serveur de clonage local…");
  try {
    const fd = new FormData();
    fd.append("reference", new Blob([encodeWav(state.voice)], { type: "audio/wav" }), "reference.wav");
    fd.append("text", text);
    fd.append("language", "fr");
    fd.append("consent", "true");
    const r = await fetch($("#server").value.replace(/\/$/, "") + "/clone", { method: "POST", body: fd });
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || "HTTP " + r.status);
    const rawBytes = Uint8Array.from(atob(j.audio), (c) => c.charCodeAt(0));
    // WAV 24 kHz d'origine conserve pour l'envoi (le detecteur le classe correctement)
    state.rawWav = rawBytes.slice().buffer;  // copie : le buffer original est consomme par decodeTo16k
    const data = watermark(await decodeTo16k(rawBytes.buffer));
    setOutput(data, "voix clonée (XTTS local)");
    log(`Voix clonée reçue : ${(data.length / SR).toFixed(1)} s`, "ok");
    state.busy = false; refresh();
    await play(data);
  } catch (e) {
    state.busy = false; refresh(); orb.set("idle");
    say("Échec", "Voir la console");
    log(`Clonage échoué : ${e.message}`, "err");
  }
}

async function cloudSynth() {
  const text = $("#text").value.trim();
  if (!text) return log("Écrivez d'abord un message.", "err");
  state.busy = true; refresh(); stopAudio();
  orb.set("working");
  say("Synthèse", "facebook/mms-tts-fra");
  log("Appel TTS /api/synthesize…");
  try {
    const r = await fetch("/api/synthesize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.audio) throw new Error(j.detail || "HTTP " + r.status);
    const data = watermark(await decodeTo16k(Uint8Array.from(atob(j.audio), (c) => c.charCodeAt(0)).buffer));
    setOutput(data, "voix générique (cloud)");
    state.busy = false; refresh();
    await play(data);
  } catch (e) {
    state.busy = false; refresh(); orb.set("idle");
    say("Cloud indisponible", "Utilisez l'écho ou le clonage local");
    log(`TTS cloud échoué : ${e.message}`, "err");
  }
}

/* ---------- Passage au Détecteur : l'audio est transmis d'onglet à onglet ---------- */
function sendToDetector() {
  if (!state.output) return log("Aucun signal à envoyer.", "err");
  const wav = encodeWav(state.output);  // WAV 16 kHz filigrane
  const candidates = [
    "http://localhost:8001/analyze",
    "https://detecte-conaudio.vercel.app/api/analyze"
  ];

  (async () => {
    let result = null, usedApi = null;
    for (const api of candidates) {
      try {
        log("Tentative : " + api, "warn");
        const fd = new FormData();
        fd.append("file", new Blob([wav], { type: "audio/wav" }), "synth.wav");
        const r = await fetch(api, { method: "POST", body: fd, signal: AbortSignal.timeout(60000) });
        const d = await r.json();
        if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
        if (typeof d.score !== "number" || !d.verdict) throw new Error("réponse inattendue");
        result = d; usedApi = api; break;
      } catch (e) {
        log("Echec " + api + " : " + String(e.message).slice(0, 90), "err");
      }
    }
    if (!result) {
      log("Aucun serveur disponible — téléchargez le WAV et déposez-le dans le détecteur.", "err");
      return;
    }
    log("Verdict : " + result.verdict + " (" + result.score + "/100) via " + usedApi, result.verdict === "synthetic" ? "warn" : "ok");
    const page = usedApi.includes("localhost") ? "http://localhost:5002" : "https://detecte-conaudio.vercel.app";
    const url = page + "/?analysis=" + encodeURIComponent(JSON.stringify(result));
    const tab = window.open(url, "_blank");
    if (!tab) log("Pop-up bloquée — autorisez les fenêtres surgissantes.", "warn");
  })();
}

/* ---------- Événements ---------- */
$("#consent").onchange = () => {
  if (!$("#consent").checked && state.recording) state.recording.recorder.stop();
  say("Prêt", $("#consent").checked ? "Appuyez sur Parler" : "Cochez l'autorisation");
  refresh();
};
$("#mic").onclick = () => (state.recording ? state.recording.recorder.stop() : startRecording());
$("#echo").onclick = makeEcho;
$("#clone").onclick = cloneVoice;
$("#synth").onclick = cloudSynth;
$("#play").onclick = () => (playing ? (stopAudio(), say("Prêt", "Lecture arrêtée")) : play(state.output));
$("#send").onclick = sendToDetector;
$("#download").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([encodeWav(state.output)], { type: "audio/wav" }));
  const source = $("#source")?.textContent || "";
  const isReal = source.includes("votre voix") || source.includes("micro") || source.includes("écho");
  a.download = (isReal ? "VOIX_REELLE_" : "SYNTHETIQUE_") + "conaudio.wav";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$("#pitch").oninput = (e) => ($("#pitchOut").textContent = (e.target.value > 0 ? "+" : "") + e.target.value);
$("#speed").oninput = (e) => ($("#speedOut").textContent = (+e.target.value).toFixed(2) + "×");
$("#text").oninput = () => ($("#count").textContent = `${$("#text").value.length} / 250`);
$("#text").oninput();

async function loadFile(f) {
  if (!f) return;
  try { setReference(await decodeTo16k(await f.arrayBuffer()), f.name); refresh(); }
  catch { log("Fichier illisible. Utilisez un WAV, MP3 ou OGG.", "err"); }
}
$("#file").onchange = (e) => loadFile(e.target.files[0]);
const drop = $("#drop");
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); loadFile(e.dataTransfer.files[0]); };

let stored = null;
try { stored = localStorage.getItem("conaudio-clone-url"); } catch {}
$("#server").value = stored || "http://localhost:8002";
$("#server").onchange = () => { try { localStorage.setItem("conaudio-clone-url", $("#server").value); } catch {} ping(); };

async function ping() {
  // Ne pas interroger pendant un clonage (le modele bloque le serveur)
  if (state.busy) return;
  let online = false, label = "en ligne";
  try {
    const r = await fetch($("#server").value.replace(/\/$/, "") + "/health", { signal: AbortSignal.timeout(12000) });
    const j = await r.json();
    online = j.model_loaded === true;
    label = online ? "en ligne" : j.error ? "erreur du modele" : "chargement";
  } catch (e) {
    // On garde le dernier etat connu : pas de faux "hors ligne"
    if (state.online) { label = "en ligne"; online = true; }
  }
  if (online !== state.online) log("Clonage local " + label, online ? "ok" : "warn");
  state.online = online;
  $("#cloneChip").dataset.state = "on";
  $("#cloneChip").textContent = "Clonage local : " + label;
  refresh();
}
setInterval(ping, 8000);

log("Simulateur initialisé", "ok");
log("MFCC, hauteur et écho calculés dans le navigateur");
if (!navigator.mediaDevices?.getUserMedia) log("Le micro exige HTTPS ou localhost.", "err");
drawContour([]);
refresh();
ping();
setInterval(ping, 8000);

"""
ConAudio — Clonage vocal LOCAL (XTTS-v2, CPU). Rien n'est envoyé vers un serveur tiers.

Installation (environnement séparé du détecteur) :
    python -m venv .venv-clone && activer l'environnement
    pip install -r requirements_clone.txt

Lancement :
    uvicorn local_clone:app --port 8002

Au premier démarrage, le modèle (environ 2 Go) est téléchargé et sa licence
(Coqui Public Model License, usage non commercial) vous est demandée dans le terminal.
"""

import base64
import io
import os
import tempfile
import threading
import traceback
from contextlib import asynccontextmanager

import numpy as np
import soundfile as sf
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware

MODEL_ID = "tts_models/multilingual/multi-dataset/xtts_v2"
ORIGINS = ["*"]
OUT_SR = 16000
MAX_TEXT = 250

_model = None
_load_error = None
_conditioning_cache = {}  # hash audio -> (gpt_cond_latent, speaker_embedding)
_lock = threading.Lock()


def _load_model():
    global _model, _load_error
    try:
        from TTS.api import TTS

        print(f"Chargement de {MODEL_ID} ...", flush=True)
        _model = TTS(MODEL_ID).to("cpu")
        print("Modèle chargé.", flush=True)
    except Exception as e:  # noqa: BLE001
        _load_error = f"{type(e).__name__}: {e}"
        print(traceback.format_exc(), flush=True)


@asynccontextmanager
async def lifespan(_app):
    _load_model()
    yield


app = FastAPI(title="ConAudio Local Clone", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST"], allow_headers=["*"])


def watermark(x: np.ndarray, strength: float = 0.003) -> np.ndarray:
    """Filigrane à étalement de spectre, identique à assets/dsp.js."""
    chips = np.empty(4096, dtype=np.float32)
    s = 0x0C0A0D10
    for i in range(4096):
        s = (s * 1664525 + 1013904223) & 0xFFFFFFFF
        chips[i] = 1.0 if s >> 31 else -1.0
    reps = int(np.ceil(len(x) / 4096))
    return np.clip(x + strength * np.tile(chips, reps)[: len(x)], -1.0, 1.0)


@app.get("/health")
@app.get("/")
def health():
    return {"ok": True, "service": "conaudio-local-clone", "model": MODEL_ID,
            "model_loaded": _model is not None, "error": _load_error}


@app.post("/clone")
def clone(
    request: Request,
    reference: UploadFile = File(...),
    text: str = Form(...),
    language: str = Form("fr"),
    consent: str = Form(""),
):
    origin = request.headers.get("origin")
    if origin and origin not in ORIGINS:
        raise HTTPException(status_code=403, detail="Origine non autorisée")
    if consent != "true":
        raise HTTPException(status_code=403, detail="Consentement requis")
    text = text.strip()
    if not text or len(text) > MAX_TEXT:
        raise HTTPException(status_code=400, detail=f"Texte vide ou trop long (max {MAX_TEXT} caractères)")
    if language not in ("fr", "en", "ar"):
        raise HTTPException(status_code=400, detail="Langue non prise en charge (fr, en, ar)")
    if _model is None:
        raise HTTPException(status_code=503, detail=_load_error or "Modèle en cours de chargement")

    raw = reference.file.read(2_000_000)
    try:
        audio, sr = sf.read(io.BytesIO(raw), dtype="float32")
    except Exception:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Référence illisible (WAV attendu)")
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    if not 3 <= len(audio) / sr <= 30:
        raise HTTPException(status_code=400, detail="La référence doit durer entre 3 et 30 secondes")

    # La référence n'est conservée que le temps de la synthèse
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "reference.wav")
        sf.write(path, audio, sr)
        try:
            with _lock:
                import hashlib
            import torch
            key = hashlib.md5(open(path,'rb').read()[:200000]).hexdigest()
            cached = _conditioning_cache.get(key)
            if cached is None:
                latents = _model.get_conditioning_latents(path, gpt_cond_len=4)
                _conditioning_cache.clear()  # une seule voix a la fois
                _conditioning_cache[key] = latents
                cached = latents
            gpt_cond_latent, speaker_embedding = cached
            nCPU = os.cpu_count() or 4
            torch.set_num_threads(nCPU)
            wav = _model.synthesizer.tts(
                text=text,
                language=language,
                gpt_cond_latent=gpt_cond_latent,
                speaker_embedding=speaker_embedding,
            )
            import torch
            import torchaudio.functional as F

            sr_out = _model.synthesizer.output_sample_rate
            wav = F.resample(torch.tensor(np.asarray(wav, dtype=np.float32)), sr_out, OUT_SR).numpy()
        except Exception as e:  # noqa: BLE001
            print(traceback.format_exc(), flush=True)
            raise HTTPException(status_code=500, detail=f"Erreur de synthèse : {str(e)[:200]}")

    out = io.BytesIO()
    sf.write(out, watermark(wav), OUT_SR, format="WAV", subtype="PCM_16")
    return {"audio": base64.b64encode(out.getvalue()).decode(), "format": "wav",
            "sample_rate": OUT_SR, "model": MODEL_ID}

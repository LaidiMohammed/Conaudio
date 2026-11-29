"""
ConAudio — Clonage vocal LOCAL (XTTS-v2, CPU). Rien n'est envoyé à un tiers.

Lancement :
    uvicorn local_clone:app --host 0.0.0.0 --port 8002

Route :
    POST /clone  (multipart: file/r/reference = voix, text = phrase)
    GET  /health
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
OUT_SR = 24000
MAX_TEXT = 250

_model = None
_load_error = None
_lock = threading.Lock()


def _load_model():
    global _model, _load_error
    try:
        import torch
        from TTS.api import TTS
        torch.set_num_threads(max(1, (os.cpu_count() or 4)))
        print(f"Chargement de {MODEL_ID} (CPU) ...", flush=True)
        _model = TTS(MODEL_ID).to("cpu")
        print("Modèle chargé.", flush=True)
    except Exception as e:
        _load_error = f"{type(e).__name__}: {e}"
        print(traceback.format_exc(), flush=True)


@asynccontextmanager
async def lifespan(_app):
    _load_model()
    yield


app = FastAPI(title="ConAudio Local Clone", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
@app.get("/")
def health():
    return {
        "ok": True,
        "service": "conaudio-local-clone",
        "model": MODEL_ID,
        "model_loaded": _model is not None,
        "error": _load_error,
    }


@app.post("/clone")
async def clone(
    file: UploadFile = File(None),
    reference: UploadFile = File(None),
    text: str = Form(...),
    language: str = Form("fr"),
    consent: str = Form(None),
    ref: UploadFile = File(None),
):
    if _load_error is not None:
        raise HTTPException(status_code=503, detail=f"Modèle indisponible: {_load_error[:300]}")
    if _model is None:
        _load_model()
    if _model is None:
        raise HTTPException(status_code=503, detail="Modèle en cours de chargement, réessaie dans 20 s")

    if not text or len(text) > MAX_TEXT:
        raise HTTPException(status_code=400, detail="Texte vide ou trop long (max 250)")

    upload = file or reference or ref
    if upload is None:
        raise HTTPException(status_code=400, detail="Fichier vocal de référence manquant")
    raw = await upload.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Fichier vocal vide")

    path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp.write(raw)
            path = tmp.name
        try:
            data, sr = sf.read(path)
            if data.ndim > 1:
                data = data.mean(axis=1)
            sf.write(path, data, sr, subtype="PCM_16")
        except Exception:
            pass

        with _lock:
            wav = _model.tts(text=text, speaker_wav=path, language=language)

        if isinstance(wav, list):
            wav = np.asarray(wav, dtype=np.float32)
        buf = io.BytesIO()
        sf.write(buf, wav, OUT_SR, format="WAV", subtype="PCM_16")
        return {
            "audio": base64.b64encode(buf.getvalue()).decode("utf-8"),
            "format": "wav",
            "sample_rate": OUT_SR,
            "model": MODEL_ID,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Erreur de synthèse : {str(e)[:300]}")
    finally:
        if path:
            try:
                os.unlink(path)
            except Exception:
                pass

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import asyncio
import json
import os
import base64
import urllib.request
import urllib.error

app = FastAPI(title="ConAudio Simulator API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

HF_TOKEN = os.environ.get("HF_TOKEN")
TTS_MODEL = "facebook/mms-tts-fra"
HF_URL = f"https://api-inference.huggingface.co/models/{TTS_MODEL}"


@app.get("/api/health")
@app.get("/")
def health():
    return {"ok": True, "service": "conaudio-simulator", "model": TTS_MODEL,
            "hf_token_set": bool(HF_TOKEN)}


class SynthRequest(BaseModel):
    text: str


def _tts_sync(text: str):
    """Appel direct à l'API TTS HF (évite InferenceClient / StopIteration)."""
    body = json.dumps({"inputs": text}).encode("utf-8")
    req = urllib.request.Request(
        HF_URL,
        data=body,
        headers={
            "Authorization": f"Bearer {HF_TOKEN}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        return resp.read()


@app.post("/api/synthesize")
@app.post("/synthesize")
async def synthesize(req: SynthRequest):
    if not HF_TOKEN:
        raise HTTPException(status_code=500, detail="HF_TOKEN manquant (à définir sur Vercel)")
    if not req.text or len(req.text) > 500:
        raise HTTPException(status_code=400, detail="Texte vide ou trop long (max 500 caractères)")
    try:
        raw = await asyncio.to_thread(_tts_sync, req.text)
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "ignore")[:200]
        if e.code == 503 or "loading" in body.lower():
            raise HTTPException(status_code=503, detail="Modèle en chargement, réessaie dans 20s")
        raise HTTPException(status_code=502, detail=f"HF HTTP {e.code}: {body}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Erreur TTS: {str(e)[:200]}")

    if not raw:
        raise HTTPException(status_code=502, detail="Réponse audio vide de Hugging Face")
    return {"audio": base64.b64encode(raw).decode("utf-8"), "format": "wav"}

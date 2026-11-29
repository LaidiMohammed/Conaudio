from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import asyncio
import os
import base64

app = FastAPI(title="ConAudio Simulator API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

HF_TOKEN = os.environ.get("HF_TOKEN")
TTS_MODEL = "facebook/mms-tts-fra"


@app.get("/api/health")
@app.get("/")
def health():
    return {"ok": True, "service": "conaudio-simulator", "model": TTS_MODEL,
            "hf_token_set": bool(HF_TOKEN)}


class SynthRequest(BaseModel):
    text: str


@app.post("/api/synthesize")
@app.post("/synthesize")
async def synthesize(req: SynthRequest):
    if not HF_TOKEN:
        raise HTTPException(status_code=500, detail="HF_TOKEN manquant (à définir sur Vercel)")
    if not req.text or len(req.text) > 500:
        raise HTTPException(status_code=400, detail="Texte vide ou trop long (max 500 caractères)")
    try:
        def _tts_sync():
            from huggingface_hub import InferenceClient
            client = InferenceClient(token=HF_TOKEN)
            return client.text_to_speech(req.text, model=TTS_MODEL)

        audio = await asyncio.to_thread(_tts_sync)
        if isinstance(audio, bytes):
            raw = audio
        elif hasattr(audio, "read"):
            raw = audio.read()
        else:
            raw = bytes(audio)
        audio_b64 = base64.b64encode(raw).decode("utf-8")
        return {"audio": audio_b64, "format": "wav"}
    except Exception as e:
        msg = str(e).lower()
        if "loading" in msg or "503" in msg:
            raise HTTPException(status_code=503, detail="Modèle en chargement, réessaie dans 20s")
        raise HTTPException(status_code=500, detail=f"Erreur TTS: {str(e)[:200]}")

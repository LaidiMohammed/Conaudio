from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import os
import base64
import requests

app = FastAPI(title="ConAudio Simulator API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

HF_TOKEN = os.environ.get("HF_TOKEN")
TTS_MODEL = "facebook/mms-tts-fra"
HF_URL = f"https://router.huggingface.co/hf-inference/models/{TTS_MODEL}"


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
        r = requests.post(
            HF_URL,
            json={"inputs": req.text},
            headers={"Authorization": f"Bearer {HF_TOKEN}"},
            timeout=90,
        )
        if r.status_code >= 400:
            body = r.text[:200]
            if r.status_code == 503 or "loading" in body.lower():
                raise HTTPException(status_code=503, detail="Modèle en chargement, réessaie dans 20s")
            raise HTTPException(status_code=502, detail=f"HF HTTP {r.status_code}: {body}")
        raw = r.content
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Erreur TTS: {str(e)[:200]}")
    if not raw:
        raise HTTPException(status_code=502, detail="Réponse audio vide de Hugging Face")
    return {"audio": base64.b64encode(raw).decode("utf-8"), "format": "wav"}

# ConAudio — Simulateur (Red Team)

Console de simulation de proximité vocale. Génère un audio TTS via Hugging Face
(`facebook/mms-tts-fra`) et mesure une similarité MFCC avec un échantillon cible.

## Stack
- Front-end : HTML/CSS/JS vanilla (une seule page, DSP maison pour les MFCC)
- Backend : Vercel Serverless Function Python (FastAPI) dans `api/`
- Modèle TTS : `facebook/mms-tts-fra` via `huggingface_hub.InferenceClient`

## Déploiement
1. `vercel` (ou import du repo GitHub dans Vercel)
2. Ajouter la variable d'environnement `HF_TOKEN` (jeton Hugging Enterprise `hf_...`)
3. Redéployer

## API
- `GET /api/health` — état du service
- `POST /api/synthesize` — `{ "text": "..." }` → `{ "audio": "<base64>", "format": "wav" }`

## Usage
1. Déposer un échantillon audio cible
2. Écrire un message
3. Lancer la synthèse → cadran de proximité MFCC + waveform
4. Envoyer au détecteur `https://deepfake-conaudio.vercel.app/api/analyze`

> Projet de recherche en sécurité audio (red team / blue team). Usage éducatif uniquement.

# FICHE TECHNIQUE — ConAudio
## Simulation d'usurpation vocale & détection de deepfake audio
**Projet de soutenance — validé le 29/11/2026 — toutes les valeurs ci-dessous ont été vérifiées en direct.**

---

## 1. Identité du projet

| Champ | Valeur vérifiée |
|---|---|
| Nom | ConAudio |
| Objectif | Démontrer la synthèse vocale (Red Team) puis la détection de deepfake audio (Blue Team) |
| Deux applications | Simulateur (Red) et Détecteur (Blue) |
| Contexte | Projet universitaire, 100 % gratuit, plan Vercel Hobby, zéro carte bancaire |
| Stack | HTML/CSS/JS vanilla (frontend) + FastAPI Python (API) + modèles locaux |
| Modèles | `coqui/XTTS-v2` (clonage) et `garystafford/wav2vec2-deepfake-voice-detector` (détection) |

---

## 2. Liens (TOUS vérifiés HTTP 200 le 29/11/2026)

### ☁️ Vercel (interfaces propres, pour la présentation)
| Rôle | URL |
|---|---|
| Simulateur | https://deepfake-conaudio.vercel.app/ |
| Détecteur | https://detecte-conaudio.vercel.app/ |
| **Tableau de bord (hub)** | https://deepfake-conaudio.vercel.app/hub.html |
| Config détecteur | https://detecte-conaudio.vercel.app/api/config |

### 🖥️ Local (démo fonctionnelle — modèles chargés)
| Rôle | URL |
|---|---|
| Simulateur | http://localhost:5001/ |
| Détecteur | http://localhost:5002/ |
| **Hub local** | http://localhost:5001/hub.html |
| API clonage | http://localhost:8002/health · POST /clone |
| API détection | http://localhost:8001/health · POST /analyze |

### 📦 GitHub (code poussé, `main...origin/main`, rien en attente)
| dépôt | URL | dernier commit |
|---|---|---|
| Simulateur | https://github.com/LaidiMohammed/Conaudio | `d624255` |
| Détecteur | https://github.com/LaidiMohammed/deepfake-conaudio | `df70003` |

---

## 3. Architecture (vérifiée)

```
Navigateur (Vercel OU localhost)
   │
   ├── "Dire avec ma voix" ──POST──> http://localhost:8002/clone   [XTTS-v2 local, CPU]
   │                                  │ retour: audio WAV base64
   │                                  ▼
   │                        waveform + proximité MFCC (calculée dans le navigateur)
   │
   └── "Envoyer au Détecteur" ─POST─> http://localhost:8001/analyze [wav2vec2 local, CPU]
                                      │ repli automatique : https://detecte-conaudio.vercel.app/api/analyze
                                      ▼
                        score /100 + verdict (synthetic|authentic) + étiquette
                                      ▼
                        ouverture du détecteur avec ?analysis=<résultat>
```

**Point critique :** les modèles (≈2 Go chacun) tournent sur le PC, pas sur Vercel. Vercel ne sert que les interfaces et fournit un repli API qui exige `HF_TOKEN` (non configuré → erreur 500). Le code essaie **toujours le local d'abord**, puis le cloud.

---

## 4. Serveurs locaux (4 processus)

| Port | Commande | Rôle |
|---|---|---|
| 5001 | `python -m http.server 5001` (dossier Conaudio) | Interface Simulateur |
| 5002 | `python -m http.server 5002` (dossier deepfake-conaudio) | Interface Détecteur |
| 8001 | `uvicorn local_detector:app --host 0.0.0.0 --port 8001` | API détection |
| 8002 | `uvicorn local_clone:app --host 0.0.0.0 --port 8002` | API clonage |

**Scripts de relance** (double-clic, dans `C:\Users\pc\`) :
`run_clone.bat`, `run_detector.bat`, `run_site_sim.bat`, `run_site_det.bat`.
Licence Coqui déjà acceptée (`tos_agreed.txt` présent dans le cache HF) → plus de question `y/n`.

---

## 5. API — contrats exacts (vérifiés)

### `GET http://localhost:8001/health`
```json
{"ok":true,"service":"conaudio-local-detector",
 "model":"garystafford/wav2vec2-deepfake-voice-detector",
 "model_loaded":true,"hf_token_set":false,"error":null}
```

### `GET http://localhost:8002/health`
```json
{"ok":true,"service":"conaudio-local-clone",
 "model":"tts_models/multilingual/multi-dataset/xtts_v2",
 "model_loaded":true,"error":null}
```

### `POST http://localhost:8002/clone`
Entrée : multipart `reference` (WAV) + `text` + `language=fr` + `consent=true`
Sortie : `{"audio":"<base64 WAV>","format":"wav","sample_rate":24000,"model":"..."}`
Temps mesuré : **≈ 45–70 s sur CPU** (variable selon la longueur de la phrase).

### `POST http://localhost:8001/analyze`
Entrée : multipart `file` (WAV)
Sortie (exemple réel mesuré) :
```json
{"score":62.0,"verdict":"synthetic","raw_label":"fake",
 "raw_score":0.6198,"model":"garystafford/wav2vec2-deepfake-voice-detector"}
```

### `GET https://detecte-conaudio.vercel.app/api/config`
```json
{"api_url":"https://detecte-conaudio.vercel.app/api/analyze","mode":"vercel"}
```

---

## 6. Algorithmes

### Côté navigateur (Simulateur, `assets/dsp.js`)
- `decodeTo16k` : décodage audio → mono 16 kHz
- `mfcc` : FFT + banque Mel (26 filtres) + DCT → coefficients MFCC
- `similarity` : similarité cosinus entre voix de référence et voix générée → cadran « Proximité MFCC »
- `toneProfile` / `framePitch` : hauteur, plage, niveau, courbe d'intonation
- `voiceEcho` / `watermark` (démo « écho » locale)
- `encodeWav` : sérialisation WAV pour l'envoi

### Modèle de clonage (local, CPU)
XTTS-v2 zero-shot : `TTS("tts_models/multilingual/multi-dataset/xtts_v2").tts(text, speaker_wav=ref, language="fr")`.
Aucun envoi vers un tiers. Licence CPML acceptée localement.

### Modèle de détection (local, CPU)
`AutoFeatureExtractor` (repli de `AutoProcessor`, absent du dépôt du modèle → erreur `NoneType` documentée) + `AutoModelForAudioClassification`.
Labels du modèle : `0 = real`, `1 = fake`.
`P(fake) ≥ 0.5` → `synthetic`, sinon `authentic`. Score = probabilité × 100.

### Spectrogramme / terrain 3D (`assets/terrain.js`, `dsp.js`)
`melSpectrogram`, `indicators` (F0 médian, part de silence, RMS), `findWatermark`.

---

## 7. Parcours de démonstration (validé)

1. Ouvrir **http://localhost:5001/hub.html** → voyants verts (4 serveurs)
2. Cliquer « Ouvrir Simulateur + Détecteur »
3. Simulateur : cocher l'autorisation → enregistrer 8–10 s (ou déposer un WAV)
4. Écrire la phrase → **« Dire avec ma voix »** → ~45–70 s → la voix clonée est écoutée
5. **« Envoyer au Détecteur »** → POST local prioritaire → nouvel onglet avec `?analysis=`
6. Détecteur : score, verdict, étiquette, rapport (Ollama si dispo, sinon scores bruts)

---

## 8. Problèmes rencontrés et solutions (à connaître par cœur)

| Problème | Cause | Solution appliquée |
|---|---|---|
| `Illegal header value b'Bearer '` | HF_TOKEN vide (`""`) | Ne pas passer `token` quand vide (modèle public) |
| `StopIteration` / `NoneType` | `InferenceClient` incompatible | Appel REST direct / modèle local |
| `LAMBDA_SIZE_EXCEEDED` (1,7 Go) | `.venv-clone` uploadé | `.vercelignore` + `.gitignore` |
| `not enough memory` (alloc_cpu) | 2 modèles + navigateur | Fermer les process python orphelins avant relance ; RAM libre ≈ 7,9 Go après nettoyage |
| Demande de licence Coqui au lancement | CPML non acceptée | `tos_agreed.txt` créé dans le cache HF |
| `HF_TOKEN manquant` sur Vercel | Aucune variable d'environnement | Le JS essaie `localhost:8001` **en premier**, puis le cloud |
| Signal non transmis au détecteur | `postMessage` fragile | Remplacé par POST direct + `?analysis=` |
| Mauvais nom de domaine | Renommages Vercel | Simulateur = `deepfake-conaudio`, Détecteur = `detecte-conaudio` |

---

## 9. État final vérifié (29/11/2026, 22:30)

- ✅ 4 ports locaux actifs (5001, 5002, 8001, 8002)
- ✅ `model_loaded: true` pour les deux modèles
- ✅ 4 URL Vercel en HTTP 200
- ✅ 2 dépôts GitHub synchronisés (`main...origin/main`)
- ✅ Test bout en bout réussi : voix clonée reçue (1,6 s) depuis la page Vercel avec le serveur local
- ✅ Hub accessible en local et sur Vercel

---

## 10. Checklist avant de présenter demain

- [ ] Double-cliquer sur les 4 `.bat` (ou vérifier les voyants du hub)
- [ ] `curl http://localhost:8001/health` → `model_loaded: true`
- [ ] `curl http://localhost:8002/health` → `model_loaded: true`
- [ ] Ouvrir le hub : **http://localhost:5001/hub.html**
- [ ] Avoir un fichier WAV vocal de secours (si le micro est refusé)
- [ ] Prévoir ~60 s d'attente pour le clonage (CPU)
- [ ] Ne pas fermer les fenêtres des serveurs pendant la démo
- [ ] Si le verdict est `authentic` sur un ton pur : c'est normal (pas une vraie voix)

---

## 11. Glossaire

**MFCC** (Mel-Frequency Cepstral Coefficients), **Mel**, **FFT**, **DCT**, **wav2vec2**, **XTTS-v2**, **zero-shot TTS**, **logits**, **softmax**, **deepfake**, **postMessage**, **tunnel inverse**, **serverless**.

---

*Fiche générée à partir de vérifications réelles effectuées le 29/11/2026. Aucune valeur inventée.*

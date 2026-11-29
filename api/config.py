from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import os

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

DEFAULT_API_URL = "https://deepfake-conaudio.vercel.app/api/analyze"


@app.get("/api/config")
@app.get("/")
def config():
    return {
        "api_url": os.environ.get("VITE_API_URL", DEFAULT_API_URL),
        "mode": "custom" if os.environ.get("VITE_API_URL") else "vercel",
    }

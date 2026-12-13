import io, os, threading
from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel
import soundfile as sf
from kokoro_onnx import Kokoro
app=FastAPI()
lock=threading.Lock()
model=None
class Request(BaseModel):
    input: str
    voice: str = "am_michael"
@app.get("/health")
def health(): return {"ok":True}
@app.post("/v1/audio/speech")
def speech(req: Request):
    global model
    if not req.input.strip() or len(req.input)>500: raise HTTPException(400,"Invalid text length")
    with lock:
        if model is None: model=Kokoro("model.onnx","voices.bin")
        samples, rate=model.create(req.input,voice="am_michael",speed=1.0,lang="en-us")
        buf=io.BytesIO()
        sf.write(buf,samples,rate,format="WAV")
        return Response(buf.getvalue(),media_type="audio/wav")

from fastapi import FastAPI

app = FastAPI(title="Antcode Fullstack API")


@app.get("/healthz")
def healthz():
    return {"ok": True}


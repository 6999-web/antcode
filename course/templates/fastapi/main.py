from fastapi import FastAPI

app = FastAPI(title="Antcode FastAPI Template")


@app.get("/")
def read_root():
    return {"ok": True, "message": "Antcode FastAPI template is running"}


@app.get("/healthz")
def healthz():
    return {"ok": True}


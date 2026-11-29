from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from api.config import router as config_router
from api.conversation import router as conversation_router
from core.config import settings

app = FastAPI(title="Harness API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(conversation_router, prefix="/api")
app.include_router(config_router, prefix="/api")
app.mount("/static", StaticFiles(directory=Path(__file__).resolve().parent / "core" / "static"), name="static")


@app.get("/", tags=["health"])
async def root() -> dict[str, str]:
    return {"name": "Harness API", "version": app.version, "docs": "/docs"}


@app.get("/health", tags=["health"])
async def health() -> dict[str, str]:
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host=settings.host, port=settings.port, reload=True)

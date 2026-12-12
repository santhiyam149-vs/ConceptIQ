"""Version 1 API router aggregating all domain routers."""

from fastapi import APIRouter

from app.api.routes import (
    dashboard,
    health,
    materials,
    practice,
    retrieval,
    revisions,
    topics,
)

api_v1_router = APIRouter()
api_v1_router.include_router(health.router)
api_v1_router.include_router(dashboard.router)
api_v1_router.include_router(materials.router)
api_v1_router.include_router(topics.router)
api_v1_router.include_router(retrieval.router)
api_v1_router.include_router(practice.router)
api_v1_router.include_router(revisions.router)

"""Pydantic schema for the health check endpoint."""

from datetime import datetime

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    """Response payload returned by GET /api/v1/health."""

    status: str = Field(..., description="Overall API health status ('ok' or 'degraded').")
    app_name: str = Field(..., description="Configured application name.")
    environment: str = Field(..., description="Current runtime environment.")
    database: str = Field(..., description="Database connectivity check result.")
    timestamp: datetime = Field(..., description="UTC timestamp of the health check.")

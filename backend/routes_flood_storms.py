from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, Column, DateTime, Float, Integer, String, Text, select
from sqlalchemy.orm import DeclarativeBase, Session

from sendaverde_core import (
    WaterLevel,
    aggregate_flood_reports,
    build_route_response,
    edge_routing_cost,
    match_confirmed_flood_edges,
)

router = APIRouter(prefix="/api", tags=["floods-and-storms"])


class Base(DeclarativeBase):
    pass


class FloodReportModel(Base):
    __tablename__ = "flood_reports"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(String(120), nullable=False, index=True)
    lat = Column(Float, nullable=False)
    lon = Column(Float, nullable=False)
    street_name = Column(String(200), nullable=True)
    edge_id = Column(String(80), nullable=True, index=True)
    water_level = Column(String(40), nullable=False)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))


class StormEventModel(Base):
    __tablename__ = "storm_events"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(160), nullable=False)
    started_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    ended_at = Column(DateTime(timezone=True), nullable=True)
    rainfall_mm = Column(Float, nullable=False, default=0.0)
    predicted_probable = Column(Boolean, nullable=False, default=False)
    actually_flooded = Column(Boolean, nullable=False, default=False)
    neighbor_reports_count = Column(Integer, nullable=False, default=0)
    confirmed_reports_count = Column(Integer, nullable=False, default=0)


class FloodReportCreate(BaseModel):
    user_id: str = Field(..., min_length=1, max_length=120)
    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    street_name: str | None = Field(default=None, max_length=200)
    edge_id: str | None = Field(default=None, max_length=80)
    water_level: WaterLevel
    notes: str | None = Field(default=None, max_length=500)


class StormEventCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    rainfall_mm: float = Field(..., ge=0.0)
    predicted_probable: bool
    actually_flooded: bool
    neighbor_reports_count: int = Field(default=0, ge=0)
    confirmed_reports_count: int = Field(default=0, ge=0)


class StormEventUpdate(BaseModel):
    rainfall_mm: float | None = Field(default=None, ge=0.0)
    predicted_probable: bool | None = None
    actually_flooded: bool | None = None
    neighbor_reports_count: int | None = Field(default=None, ge=0)
    confirmed_reports_count: int | None = Field(default=None, ge=0)
    ended_at: datetime | None = None


def get_db_placeholder():
    raise RuntimeError("Conectá tu dependencia get_db de sesión SQLAlchemy")


@router.post("/flood-reports", status_code=201)
def create_flood_report(payload: FloodReportCreate, db: Session = Depends(get_db_placeholder)):
    row = FloodReportModel(
        user_id=payload.user_id.strip(),
        lat=payload.lat,
        lon=payload.lon,
        street_name=payload.street_name.strip() if payload.street_name else None,
        edge_id=payload.edge_id.strip() if payload.edge_id else None,
        water_level=payload.water_level,
        notes=payload.notes.strip() if payload.notes else None,
        created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    db.commit()
    db.refresh(row)

    all_rows = db.scalars(select(FloodReportModel)).all()
    raw_list = [
        {
            "id": r.id,
            "user_id": r.user_id,
            "lat": r.lat,
            "lon": r.lon,
            "street_name": r.street_name,
            "edge_id": r.edge_id,
            "water_level": r.water_level,
            "created_at": r.created_at,
        }
        for r in all_rows
    ]
    clusters = aggregate_flood_reports(raw_list)
    return {
        "id": row.id,
        "status_note": "Se confirma con al menos 2 usuarios distintos en 15 m o en la misma calle (ventana 30 min).",
        "active_clusters": clusters,
    }


@router.get("/flood-reports/active")
def list_active_flood_reports(db: Session = Depends(get_db_placeholder)):
    all_rows = db.scalars(select(FloodReportModel)).all()
    raw_list = [
        {
            "id": r.id,
            "user_id": r.user_id,
            "lat": r.lat,
            "lon": r.lon,
            "street_name": r.street_name,
            "edge_id": r.edge_id,
            "water_level": r.water_level,
            "created_at": r.created_at,
        }
        for r in all_rows
    ]
    return {"clusters": aggregate_flood_reports(raw_list)}


@router.post("/storms", status_code=201)
def create_storm_event(payload: StormEventCreate, db: Session = Depends(get_db_placeholder)):
    storm = StormEventModel(
        name=payload.name.strip(),
        rainfall_mm=payload.rainfall_mm,
        predicted_probable=payload.predicted_probable,
        actually_flooded=payload.actually_flooded,
        neighbor_reports_count=payload.neighbor_reports_count,
        confirmed_reports_count=payload.confirmed_reports_count,
        started_at=datetime.now(timezone.utc),
    )
    db.add(storm)
    db.commit()
    db.refresh(storm)
    return {"id": storm.id, "name": storm.name}


@router.patch("/storms/{storm_id}")
def update_storm_event(storm_id: int, payload: StormEventUpdate, db: Session = Depends(get_db_placeholder)):
    storm = db.get(StormEventModel, storm_id)
    if not storm:
        raise HTTPException(status_code=404, detail="Tormenta no encontrada")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(storm, field, value)

    db.commit()
    db.refresh(storm)
    return {"id": storm.id, "name": storm.name, "actually_flooded": storm.actually_flooded}


@router.get("/storms/summary")
def get_storms_summary(db: Session = Depends(get_db_placeholder)):
    storms = db.scalars(select(StormEventModel).order_by(StormEventModel.started_at.desc())).all()
    predicted_probable_list = [s for s in storms if s.predicted_probable]
    true_positives = [s for s in predicted_probable_list if s.actually_flooded]

    observed_hit_rate = (
        round(len(true_positives) / len(predicted_probable_list), 4)
        if predicted_probable_list
        else None
    )

    return {
        "total_storms": len(storms),
        "predicted_probable_count": len(predicted_probable_list),
        "confirmed_flooded_when_predicted_probable": len(true_positives),
        "observed_hit_rate": observed_hit_rate,
        "storms": [
            {
                "id": s.id,
                "name": s.name,
                "started_at": s.started_at.isoformat(),
                "ended_at": s.ended_at.isoformat() if s.ended_at else None,
                "rainfall_mm": s.rainfall_mm,
                "predicted_probable": s.predicted_probable,
                "actually_flooded": s.actually_flooded,
                "neighbor_reports_count": s.neighbor_reports_count,
                "confirmed_reports_count": s.confirmed_reports_count,
            }
            for s in storms
        ],
    }
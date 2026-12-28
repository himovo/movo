"""Community media cost estimates, independent of subscriptions and balances."""
import logging
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from app.core.db import get_db


def select_rate(card, resolution):
    key = str(resolution or "").upper().replace("*", "X")
    tiers = {r["resolution"].upper().replace("*", "X"): r for r in card.get("tiers", [])}
    if key in tiers:
        return tiers[key]
    sides = key.split("X")
    if len(sides) == 2 and all(s.isdigit() for s in sides):
        width, height = map(int, sides)
        for alias in (f"{min(width, height)}P", f"{round(max(width, height) / 1024)}K"):
            if alias in tiers:
                return tiers[alias]
    return card


def usage_row(config, kind, user_id, *, inputs=0, outputs=None, resolution="", usage=None):
    card = (config.get("media") or {}).get(kind + "Rate") or {}
    rate = select_rate(card, resolution)
    unit = card.get("unit", "image" if kind == "image" else "second")
    usage = usage or {}
    incoming, outgoing = inputs, outputs
    if unit == "request":
        incoming, outgoing = 0, 1
    if unit == "tokens":
        incoming = usage.get("input_tokens", usage.get("prompt_tokens"))
        outgoing = usage.get("output_tokens", usage.get("completion_tokens"))
    amount = None
    if card and incoming is not None and outgoing is not None:
        amount = sum(Decimal(str(q)) * Decimal(str(rate[k]))
                     for q, k in ((incoming, "input"), (outgoing, "output")))
        if unit == "tokens":
            amount /= 1000000
    return dict(main_id=config["main_id"], user_id=user_id, model_id=config["id"],
                model=config["model_name"], kind=kind, resolution=resolution,
                inputs=inputs, outputs=outputs, unit=unit, rate=rate, currency=card.get("currency"),
                billed_inputs=incoming, billed_outputs=outgoing,
                cost=float(amount) if amount is not None else None, created_at=datetime.now(timezone.utc))


async def record_image(config, user_id, data, size="", inputs=0):
    if not config.get("main_id") or not config.get("id"):
        return
    try:
        data = data if isinstance(data, dict) else {}
        usage = data.get("usage") or {}
        output = data.get("output")
        choices = (output.get("choices") or []) if isinstance(output, dict) else []
        images = sum(1 for choice in choices for part in (choice.get("message") or {}).get("content", [])
                     if isinstance(part, dict) and part.get("image"))
        items = data.get("data")
        count = usage.get("image_count") or images or (len(items) if isinstance(items, list) else 0) or 1
        resolution = usage.get("size") or data.get("size") or size or (config.get("settings") or {}).get("size", "")
        row = usage_row(config, "image", user_id, inputs=inputs, outputs=int(count),
                        resolution=resolution, usage=usage)
        request = data.get("request_id") or uuid4().hex
        key = f"image:{config['main_id']}:{config['id']}:{request}"
        await get_db().media_usage.update_one({"_id": key}, {"$setOnInsert": row}, upsert=True)
    except Exception:
        logging.getLogger(__name__).exception("Image usage recording failed")

"""Short-lived image transport cache. Provider messages always contain the original URLs."""
from collections import OrderedDict
from hashlib import sha256
import asyncio
import logging
from time import monotonic

LOG = logging.getLogger(__name__)
PREFIX = "movo-image:"


class ImageMiss(Exception):
    pass


def _images(messages):
    for message in messages:
        content = message.get("content")
        if not isinstance(content, list):
            continue
        for block in content:
            if not isinstance(block, dict):
                continue
            if block.get("type") == "tool-result":
                yield from _images([block])
            elif block.get("type") == "image_url" and isinstance(block.get("image_url"), dict):
                yield block["image_url"]


class ImageCache:
    def __init__(self, limit=64 * 1024 * 1024, ttl=600):
        self.limit = limit
        self.ttl = ttl
        self.entries = OrderedDict()
        self.size = 0
        self.timer = None

    def _drop(self):
        _, (_, url) = self.entries.popitem(last=False)
        self.size -= len(url)

    def _expire(self):
        now = monotonic()
        while self.entries and next(iter(self.entries.values()))[0] <= now:
            self._drop()

    def _sweep(self):
        self.timer = None
        self._expire()
        if self.entries:
            self._schedule()

    def _schedule(self):
        if self.timer is None:
            deadline = next(iter(self.entries.values()))[0]
            self.timer = asyncio.get_running_loop().call_later(max(0, deadline - monotonic()), self._sweep)

    def resolve(self, request, claims, wire_bytes):
        scope = (claims.tenant_id, claims.user_id, claims.profile_version,
                 claims.model_instance_id, request.sessionId)
        if not all(scope) or any(len(part) > 512 for part in scope):
            if request.imageRefs:
                raise ImageMiss
            return False

        self._expire()
        pending = {}
        saved = total = hits = 0
        for image in _images(request.messages):
            url = image.get("url")
            if not isinstance(url, str):
                continue
            if request.imageRefs and url.startswith(PREFIX):
                entry = self.entries.get((scope, url))
                if not entry or total + len(entry[1]) > self.limit:
                    raise ImageMiss
                ref = url
                url = image["url"] = entry[1]
                saved += len(url) - len(ref)
                hits += 1
            elif url.startswith("data:image/") and url.isascii() and ";base64," in url[:128]:
                ref = PREFIX + sha256(url.encode("ascii")).hexdigest()
            else:
                continue
            total += len(url)
            pending[(scope, ref)] = url

        LOG.info("model_image_transfer session_id=%r request_bytes=%s image_bytes=%d reused=%d saved_bytes=%d",
                 request.sessionId, wire_bytes, total, hits, saved)
        if not pending or total > self.limit or len(pending) > 256:
            return False
        expires = monotonic() + self.ttl
        for key, url in pending.items():
            if key not in self.entries:
                self.size += len(url)
            self.entries[key] = (expires, url)
            self.entries.move_to_end(key)
        while self.size > self.limit or len(self.entries) > 2048:
            self._drop()
        self._schedule()
        return True


image_cache = ImageCache()

"""Stream bounded MP4 files into tenant storage. Never forward credentials to result hosts."""
import asyncio
import tempfile
from pathlib import Path
import shutil
from .result_transport import result_stream

from app.utils.oss_uploader import AliyunOSSUploader


async def download(client, config, job):
    with tempfile.NamedTemporaryFile() as tmp:
        async with result_stream(client, config, job["source"]) as response:
            response.raise_for_status()
            async for part in response.aiter_bytes(256 * 1024):
                if tmp.tell() + len(part) > 512 * 1024 * 1024:
                    raise ValueError("video_too_large")
                tmp.write(part)
        tmp.seek(0)
        if tmp.read(12)[4:8] != b"ftyp":
            raise ValueError("invalid_mp4")
        tmp.seek(0)
        return await asyncio.to_thread(store, tmp, job)


def store(tmp, job):
    storage = AliyunOSSUploader()
    path = storage.generate_object_path(job["user_id"], job["_id"] + ".mp4", now=job.get("created_at"))
    if storage.storage_backend == "local":
        dest = storage.local_file_path(path)
        dest.parent.mkdir(exist_ok=True, parents=True)
        with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as output:
            staging = Path(output.name)
            try:
                shutil.copyfileobj(tmp, output)
                output.close()
                staging.replace(dest)
            finally:
                staging.unlink(missing_ok=True)
    else:
        storage.bucket.put_object_from_file(path, tmp.name, headers={"Content-Type": "video/mp4"})
    return path

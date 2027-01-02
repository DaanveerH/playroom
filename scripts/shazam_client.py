"""Optional standalone helper. Read one short WAV on stdin and send its fingerprint."""
import asyncio
import json
import sys

from aiohttp_retry import ExponentialRetry
from shazamio import Shazam
from shazamio.client import HTTPClient
from shazamio.exceptions import RateLimited


async def main():
    # The app decides when to send another sample. Do not retry a throttled request.
    async with HTTPClient(retry_options=ExponentialRetry(attempts=1)) as http:
        client = Shazam(http_client=http)
        try:
            answer = await asyncio.wait_for(client.recognize(sys.stdin.buffer.read()), timeout=10)
        except RateLimited:
            print(json.dumps({'limited': True}))
            return
    # The reply can include request diagnostics and device/location fields.
    print(json.dumps({k: answer[k] for k in ('matches', 'track') if k in answer}))


if __name__ == '__main__':
    asyncio.run(main())

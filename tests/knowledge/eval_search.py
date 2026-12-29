"""Retrieval eval: each query must return a hit from its expected page.

Runs `search_docs` of the pinned opencrane over the committed index in .opencrane/, and
reads the `ask-ose` skill that the server and the published package serve:

    uv run --with 'mcp<1.29' python tests/knowledge/eval_search.py
"""

import asyncio
import os
import re
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

ROOT = Path(__file__).resolve().parents[2]
SITE = "https://www.opensourceeurope.org"
TOP_K = 5
SKILL_URI = "skill://ask-ose/SKILL.md"

# (query, URL prefix that the source URL of a top hit must start with, and
# optionally a passage that the same hit must contain)
CASES = [
    ("how do we end the hosting agreement / termination notice", f"{SITE}/term-conditions/"),
    ("what happens to the remaining balance when the hosting agreement is terminated", f"{SITE}/term-conditions/"),
    ("how much notice before in-person fundraising events", f"{SITE}/term-conditions/"),
    # OpenCrane splits these long sections, and the second part has no section
    # heading or anchor, so these cases check that search still finds it.
    ("what must the initiative do to remain in compliance with the protocols",
     f"{SITE}/term-conditions/", "Requirements Imposed on the Initiative"),
    ("which expenses are charged in addition to the administrative contribution",
     f"{SITE}/term-conditions/", "In addition to the administrative contribution"),
    ("what happens once the successor organization meets the qualifications",
     f"{SITE}/term-conditions/", "Upon determining that the Successor"),
    ("What is Open Source Europe and what does it do?", f"{SITE}/docs/"),
]


async def main() -> int:
    version = (ROOT / ".opencrane" / "opencrane-version").read_text().strip()
    env = dict(os.environ)
    env.setdefault("MILVUS_DB_PATH", str(ROOT / ".opencrane" / "milvus.db"))
    params = StdioServerParameters(
        command="uvx",
        args=[
            "--constraints", str(ROOT / ".opencrane" / "constraints.txt"),
            f"opencrane@{version}", "serve", "--transport", "stdio",
        ],
        env=env,
        # The server reads more than milvus.db from .opencrane/ in its working directory.
        cwd=str(ROOT),
    )
    failures = 0
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            skill = (await session.read_resource(SKILL_URI)).contents[0].text
            ok = "search_docs" in skill
            failures += not ok
            print(f"{'PASS' if ok else 'FAIL'}: {SKILL_URI} is served")
            for query, expected, *passage in CASES:
                result = await session.call_tool("search_docs", {"query": query, "limit": TOP_K})
                text = "\n".join(getattr(c, "text", "") for c in result.content)
                # Split the result into hits at each "Source:" line, and read the URL
                # from that line, not from links inside the chunk text.
                hits = re.findall(r"^Source: (\S+)\n(.*?)(?=^Source: |\Z)", text, flags=re.M | re.S)
                urls = [url for url, _ in hits]
                ok = any(url.startswith(expected) and all(p in body for p in passage) for url, body in hits)
                failures += not ok
                print(f"{'PASS' if ok else 'FAIL'}: {query!r} -> expected {expected}")
                if not ok:
                    print("  got:", sorted(set(urls)) or text[:500])
    total = len(CASES) + 1
    print(f"{total - failures}/{total} passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))

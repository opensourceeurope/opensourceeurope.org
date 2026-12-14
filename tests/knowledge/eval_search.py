"""Retrieval eval: each query must return a hit from its expected page.

Runs `search_docs` of the pinned opencrane over the committed index in .opencrane/:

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

# (query, URL prefix that the source URL of at least one top hit must start with)
CASES = [
    ("how do we end the hosting agreement / termination notice", f"{SITE}/term-conditions/"),
    ("what happens to the remaining balance when the hosting agreement is terminated", f"{SITE}/term-conditions/"),
    ("how much notice before in-person fundraising events", f"{SITE}/term-conditions/"),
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
            for query, expected in CASES:
                result = await session.call_tool("search_docs", {"query": query, "limit": TOP_K})
                text = "\n".join(getattr(c, "text", "") for c in result.content)
                # Read only the "Source:" line of each hit, not links inside chunk text.
                urls = re.findall(r"^Source: (\S+)", text, flags=re.M)
                ok = any(u.startswith(expected) for u in urls)
                failures += not ok
                print(f"{'PASS' if ok else 'FAIL'}: {query!r} -> expected {expected}")
                if not ok:
                    print("  got:", sorted(set(urls)) or text[:500])
    print(f"{len(CASES) - failures}/{len(CASES)} passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))

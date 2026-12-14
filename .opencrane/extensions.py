"""OpenCrane extensions for the OSE knowledge base.

The `open-source-europe` source reads the Starlight docs in
docs/ directly, and the `terms-of-hosting` source reads
src/content/legal/term-conditions.md (see config.yaml). These preprocessors turn the
Starlight-only syntax into plain Markdown before the `llms` step builds
llms-full.txt, so the chat searches text, not markup. OpenCrane runs them in
order, after it reads the frontmatter and before it handles images and links.
"""

import re
import unicodedata
from pathlib import Path

from opencrane import OpenCraneConfig

SITE = "https://www.opensourceeurope.org"
ASIDE_LABELS = {"note": "Note", "tip": "Tip", "caution": "Caution", "danger": "Danger"}


def mdx_syntax(content: str, file_path: Path, project_name: str) -> str:
    """Drop MDX imports and card wrappers, and turn a link card into a list item."""
    content = re.sub(r"^import .*$\n?", "", content, flags=re.M)
    content = re.sub(r"^[ \t]*</?CardGrid>[ \t]*$", "", content, flags=re.M)

    def link_card(match: re.Match) -> str:
        attrs = dict(re.findall(r'(\w+)="([^"]*)"', match.group(1)))
        line = f"- [{attrs.get('title', '')}]({attrs.get('href', '')})"
        return line + (f": {attrs['description']}" if attrs.get("description") else "")

    return re.sub(r"^[ \t]*<LinkCard\s+(.*?)\s*/>[ \t]*$", link_card, content, flags=re.M)


def starlight_asides(content: str, file_path: Path, project_name: str) -> str:
    """Turn a `:::note` block into a blockquote that starts with its kind."""

    def aside(match: re.Match) -> str:
        label = ASIDE_LABELS.get(match.group(1), match.group(1).capitalize())
        lines = match.group(2).strip().split("\n")
        # Keep a label the author already wrote, such as "**Important**:".
        if not lines[0].startswith("**"):
            lines[0] = f"**{label}:** {lines[0]}"
        return "\n".join(f"> {line}" if line.strip() else ">" for line in lines)

    return re.sub(r"^:::(\w+)\n(.*?)\n:::$", aside, content, flags=re.M | re.S)


def absolute_docs_links(content: str, file_path: Path, project_name: str) -> str:
    """Make links to docs pages absolute, so an answer quotes a working address."""
    content = re.sub(r"\]\((/docs/[^)]*)\)", lambda m: f"]({SITE}{m.group(1)})", content)
    return re.sub(r"\n{3,}", "\n\n", content)


def unpinned_mcp_package(content: str, file_path: Path, project_name: str) -> str:
    """Drop the version from `ose-knowledge-mcp==X.Y.Z`.

    Each release rewrites the pin in docs/, and that push runs the refresh.
    With the version in the index, the refresh opens a `fix:` pull request,
    which cuts the next release. Without it, a release changes no chunks.
    """
    return re.sub(r"\bose-knowledge-mcp==[0-9A-Za-z.+_-]+", "ose-knowledge-mcp", content)


def github_slug(heading: str) -> str:
    """Build the heading ID that Astro gives a heading, with the github-slugger rule.

    OpenCrane's default slug turns `3. RELATIONSHIP & PROCESS` into
    `3-relationship-process`, and the page has `3-relationship--process`.
    github-slugger keeps letters, numbers, `_`, `-` and spaces, then turns each
    space into a hyphen.
    """
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading).lower()
    kept = "".join(
        ch for ch in text
        if ch in " -" or unicodedata.category(ch)[0] in "LMN" or unicodedata.category(ch) == "Pc"
    )
    return kept.replace(" ", "-")


class Config(OpenCraneConfig):
    markdown_preprocessors = [mdx_syntax, starlight_asides, absolute_docs_links, unpinned_mcp_package]

    def section_anchor_for(self, heading: str | None) -> str | None:
        """Link a chunk to the heading ID that the rendered page has."""
        return github_slug(heading) if heading else None

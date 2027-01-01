#!/usr/bin/env python3
"""Build the complete dist/ directory: HTML, CSS, assets, and static files.

- Assembles HTML pages from src/pages/ + src/partials/ (@include directives)
- Builds CSS via Tailwind CLI (src/input.css → dist/assets/styles.css)
- Copies assets/ into dist/assets/
- Copies static/ files (robots.txt, sitemap.xml, etc.) into dist/ root

Usage:
    python3 build.py            # Development build
    python3 build.py --minify   # Production build (minified CSS)
"""

import argparse
import fcntl
import legal_release
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

PARTIALS_DIR = "src/partials"
PAGES_DIR = "src/pages"
ASSETS_DIR = "assets"
STATIC_DIR = "static"
DIST_DIR = "dist"
BUILD_LOCK = ".build.lock"
BUILD_LOCK_TIMEOUT_SEC = 120
CSS_INPUT = "src/input.css"
CSS_OUTPUT = os.path.join(DIST_DIR, "assets", "styles.css")
WEBGL_HERO_OUTPUT = os.path.join(DIST_DIR, "assets", "webgl-hero.js")
TRACKING_OUTPUT = os.path.join(DIST_DIR, "assets", "tracking.js")
TAILWINDCSS = os.path.expanduser("~/.local/bin/tailwindcss")
INCLUDE_RE = re.compile(r"^\s*<!-- @include (\S+) -->\s*$")
ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
TAILWIND_SETUP = os.path.join(ROOT_DIR, "scripts", "ensure-tailwind.sh")
SOCIAL_PREVIEW_PATH = os.path.join(ROOT_DIR, ASSETS_DIR, "arc-forge-social-preview.png")
MENU_BY_PAGE = {
    "index.html": "home",
    "product.html": "product",
    "pricing.html": "pricing",
    "company.html": "company",
    "developer.html": "developer",
    "news.html": "news",
    "contact.html": "contact",
    "message.html": "contact",
}


def social_preview_hash() -> str:
    if not os.path.isfile(SOCIAL_PREVIEW_PATH):
        return "00000000"
    with open(SOCIAL_PREVIEW_PATH, "rb") as preview_file:
        return hashlib.md5(preview_file.read()).hexdigest()[:8]


def build_tokens() -> dict[str, str]:
    return {"{{SOCIAL_PREVIEW_HASH}}": social_preview_hash()}


def current_menu_for_page(page_path):
    rel_path = os.path.relpath(page_path, PAGES_DIR)
    if rel_path.startswith(f"news{os.sep}"):
        return "news"
    return MENU_BY_PAGE.get(os.path.basename(page_path))


def expand_includes(text: str, stack: tuple[str, ...] = ()) -> str:
    """Expand <!-- @include partial.html --> directives, including nested partials."""
    output: list[str] = []
    for line in text.splitlines(keepends=True):
        match = INCLUDE_RE.match(line)
        if not match:
            output.append(line)
            continue

        partial_name = match.group(1)
        if partial_name in stack:
            chain = " -> ".join((*stack, partial_name))
            print(f"Error: Circular partial include: {chain}", file=sys.stderr)
            sys.exit(1)

        partial_path = os.path.join(PARTIALS_DIR, partial_name)
        if not os.path.isfile(partial_path):
            print(f"Error: Partial not found: {partial_path}", file=sys.stderr)
            sys.exit(1)

        with open(partial_path, encoding="utf-8") as partial_file:
            nested = partial_file.read()
        output.append(expand_includes(nested, stack=(*stack, partial_name)))

    return "".join(output)


LEGAL_ROUTES = {"privacy", "terms", "legal/dpa", "legal/use", "legal/subprocessors", "legal/choices"}


def legal_pdfs(documents):
    editions = json.loads(Path("generated/editions.json").read_bytes())
    if set(editions) != LEGAL_ROUTES:
        raise ValueError("Unexpected legal history")
    files = {}
    for route, rows in editions.items():
        expected = []
        for row in rows:
            version = row["version"]
            if not re.fullmatch(r"[0-9]+[.][0-9]+|original", version):
                raise ValueError(version)
            name = route.split("/")[-1] + "-" + version + ".pdf"
            if name != row["file"] or name in files:
                raise ValueError(name)
            raw = (Path("generated/pdf") / name).read_bytes()
            if not raw.startswith(b"%PDF-") or hashlib.sha256(raw).hexdigest() != row["pdf"]:
                raise ValueError(f"Unexpected PDF for {route}")
            files[name] = raw
            expected.append(name)
        links = re.findall(r'href="/legal/versions/([^"]+)" download', documents[route + ".html"])
        if not expected or links != [expected[0], *expected]:
            raise ValueError(f"Incorrect download or version history for {route}")
    return files


def legal_documents():
    """Verify the export from arcforgelabs/legal before replacing dist."""
    release = json.loads(Path("legal-release.json").read_bytes())
    if release["schema"] != 1 or set(release["documents"]) != LEGAL_ROUTES:
        raise ValueError("Invalid legal release")
    documents = {}
    for route, digest in release["documents"].items():
        raw = Path(f"generated/legal/{route}.html").read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError(f"Unexpected wording for {route}. Export again from arcforgelabs/legal.")
        documents[route + ".html"] = raw.decode("utf-8")
    return documents


def build_page(page_path, output_path, documents=None):
    with open(page_path, encoding="utf-8") as page_file:
        html = expand_includes(page_file.read())
    current_menu = current_menu_for_page(page_path)
    if current_menu:
        html = html.replace("<body>", f'<body data-current-menu="{current_menu}">', 1)

    for token, value in build_tokens().items():
        html = html.replace(token, value)

    route = Path(page_path).relative_to(PAGES_DIR).as_posix()
    marker = "        <!-- @legal -->\n"
    if documents is not None and route in documents:
        main = html.partition('<main id="main">')[2].partition('</main>')[0]
        if route == "legal/choices.html":
            main = re.sub(r"<script>.*?</script>", "", main, count=1, flags=re.S)
        if html.count(marker) != 1 or main.strip() != marker.strip():
            raise ValueError(f"Missing or duplicate legal document slot: {route}")
        html = html.replace(marker, documents.pop(route))
    if "<!-- @legal" in html:
        raise ValueError(f"Unresolved legal document slot: {route}")

    with open(output_path, "w") as f:
        f.write(html)


def render_text_tokens(text: str) -> str:
    for token, value in build_tokens().items():
        text = text.replace(token, value)
    return text


def build_css(minify=False):
    """Build CSS with Tailwind CLI."""
    # Always run the setup check so a changed pinned release replaces a
    # previously cached CLI before CSS is generated.
    try:
        subprocess.run([TAILWIND_SETUP, TAILWINDCSS], cwd=ROOT_DIR, check=True)
    except FileNotFoundError as error:
        print(
            f"Error: Cannot bootstrap Tailwind CSS; required command is missing: {error.filename}",
            file=sys.stderr,
        )
        print("  Setup step: scripts/ensure-tailwind.sh downloads the standalone CLI.", file=sys.stderr)
        raise SystemExit(1) from error
    except subprocess.CalledProcessError as error:
        print("Error: Tailwind CSS bootstrap failed.", file=sys.stderr)
        print("  Setup step: scripts/ensure-tailwind.sh must download the standalone CLI.", file=sys.stderr)
        raise SystemExit(error.returncode) from error
    if not os.access(TAILWINDCSS, os.X_OK):
        print(f"Error: Tailwind CLI is not executable at {TAILWINDCSS}", file=sys.stderr)
        sys.exit(1)

    cmd = [TAILWINDCSS, "-i", CSS_INPUT, "-o", CSS_OUTPUT]
    if minify:
        cmd.append("--minify")

    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        print(f"Error building CSS:\n{result.stderr}", file=sys.stderr)
        sys.exit(1)

    size = os.path.getsize(CSS_OUTPUT)
    label = "minified" if minify else "dev"
    print(f"  styles.css ({size:,} bytes, {label})")


def file_hash(path: str) -> str:
    digest = hashlib.md5()
    with open(path, "rb") as asset_file:
        for chunk in iter(lambda: asset_file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()[:8]


def cache_bust_asset_links():
    """Stamp built HTML with asset hashes before smoke tests and deployment."""
    if not os.path.isfile(CSS_OUTPUT):
        print("Error: Missing asset for cache busting: styles.css", file=sys.stderr)
        sys.exit(1)

    assets = [
        {
            "label": "styles.css",
            "path": CSS_OUTPUT,
            "pattern": re.compile(r'(href=")/?assets/styles\.css(?:\?v=[^"]*)?'),
            "replacement": '/assets/styles.css',
        },
    ]

    optional_scripts = [
        ("webgl-hero.js", WEBGL_HERO_OUTPUT, "webgl-hero.js"),
        ("tracking.js", TRACKING_OUTPUT, "tracking.js"),
    ]
    # Site assets (copied from assets/site/).
    for filename in ("oc-theme.css", "site.css", "site.js", "lobster-art.js", "bench.js"):
        path = os.path.join(DIST_DIR, "assets", "site", filename)
        if os.path.isfile(path):
            attribute = "href" if filename.endswith(".css") else "src"
            assets.append(
                {
                    "label": f"site/{filename}",
                    "path": path,
                    "pattern": re.compile(rf'({attribute}=")/?assets/site/{re.escape(filename)}(?:\?v=[^"]*)?'),
                    "replacement": f"/assets/site/{filename}",
                }
            )
    for label, path, filename in optional_scripts:
        if os.path.isfile(path):
            assets.append(
                {
                    "label": label,
                    "path": path,
                    "pattern": re.compile(rf'(src=")/?assets/{re.escape(filename)}(?:\?v=[^"]*)?'),
                    "replacement": f'/assets/{filename}',
                }
            )

    hashes = {asset["label"]: file_hash(asset["path"]) for asset in assets}
    updated = 0

    for root, _, files in os.walk(DIST_DIR):
        for filename in files:
            if not filename.endswith(".html"):
                continue
            path = os.path.join(root, filename)
            html = open(path, encoding="utf-8").read()
            next_html = html
            for asset in assets:
                label = asset["label"]
                replacement = rf'\1{asset["replacement"]}?v={hashes[label]}'
                next_html = asset["pattern"].sub(replacement, next_html)
            if next_html != html:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(next_html)
                updated += 1

    for label, digest in hashes.items():
        print(f"  {label} hash: {digest}")
    print(f"  updated {updated} html file(s)")


def acquire_build_lock():
    lock_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), BUILD_LOCK)
    lock_file = open(lock_path, "w", encoding="utf-8")
    deadline = time.time() + BUILD_LOCK_TIMEOUT_SEC
    while True:
        try:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return lock_file
        except BlockingIOError:
            if time.time() > deadline:
                lock_file.close()
                print("Error: timed out waiting for build lock (.build.lock)", file=sys.stderr)
                sys.exit(1)
            time.sleep(0.05)


def run_build(*, minify: bool = False, no_css: bool = False) -> None:
    legal_release.verify()
    documents = legal_documents()
    pdfs = legal_pdfs(documents)
    saved_css = None
    if no_css and os.path.isfile(CSS_OUTPUT):
        with open(CSS_OUTPUT, "rb") as f:
            saved_css = f.read()

    if os.path.isdir(DIST_DIR):
        shutil.rmtree(DIST_DIR)
    os.makedirs(os.path.join(DIST_DIR, "assets"))

    archive = Path(DIST_DIR) / "legal/versions"
    archive.mkdir(parents=True)
    for name, raw in pdfs.items():
        (archive / name).write_bytes(raw)

    # HTML
    print("Building pages...")
    for root, dirs, files in os.walk(PAGES_DIR):
        dirs.sort()
        for filename in sorted(files):
            if filename.endswith(".html"):
                page_path = os.path.join(root, filename)
                rel_path = os.path.relpath(page_path, PAGES_DIR)
                output_path = os.path.join(DIST_DIR, rel_path)
                os.makedirs(os.path.dirname(output_path), exist_ok=True)
                print(f"  {rel_path}")
                build_page(page_path, output_path, documents)

    if documents:
        raise ValueError(f"Missing legal pages: {sorted(documents)}")
    shutil.copyfile("legal-release.json", os.path.join(DIST_DIR, "legal-release.json"))

    # Assets
    if os.path.isdir(ASSETS_DIR):
        shutil.copytree(ASSETS_DIR, os.path.join(DIST_DIR, ASSETS_DIR), dirs_exist_ok=True)

    # CSS
    if not no_css:
        print("Building CSS...")
        build_css(minify=minify)
    elif saved_css is not None:
        with open(CSS_OUTPUT, "wb") as f:
            f.write(saved_css)
        print(f"  styles.css (preserved, {len(saved_css):,} bytes)")
    else:
        print("  styles.css missing; rebuilding CSS...")
        build_css(minify=minify)

    cache_bust_asset_links()

    # Static files (robots.txt, sitemap.xml, etc.)
    if os.path.isdir(STATIC_DIR):
        for filename in os.listdir(STATIC_DIR):
            src = os.path.join(STATIC_DIR, filename)
            dest = os.path.join(DIST_DIR, filename)
            if os.path.isfile(src):
                try:
                    text = open(src, encoding="utf-8").read()
                except UnicodeDecodeError:
                    shutil.copy2(src, dest)
                    continue
                with open(dest, "w", encoding="utf-8") as f:
                    f.write(render_text_tokens(text))

    print("Done.")


def main():
    parser = argparse.ArgumentParser(description="Build dist/ directory")
    parser.add_argument("--minify", action="store_true", help="Minify CSS output")
    parser.add_argument("--no-css", action="store_true", help="Skip CSS build (for dev watcher)")
    args = parser.parse_args()

    if not os.path.isdir(PARTIALS_DIR) or not os.path.isdir(PAGES_DIR):
        print("Error: Run from the project root (src/partials/ and src/pages/ not found)")
        sys.exit(1)

    lock_file = acquire_build_lock()
    try:
        run_build(minify=args.minify, no_css=args.no_css)
    finally:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
        lock_file.close()


if __name__ == "__main__":
    main()

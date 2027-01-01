"""Import a pinned public legal release. The normal website build stays offline."""
import hashlib
import io
import json
from pathlib import Path
import re
from urllib.request import urlopen
from zipfile import ZipFile, ZipInfo

ROUTES = {"terms", "privacy", "legal/dpa", "legal/choices", "legal/subprocessors", "legal/use"}


def pin():
    data = json.loads(Path("legal.lock").read_bytes())
    if data.get("repository") != "arcforgelabs/legal" or not re.fullmatch("[0-9a-f]{40}", data["commit"]):
        raise ValueError("Invalid legal release pin")
    return data


def filename(route, row):
    if not re.fullmatch(r"original|[0-9]+[.][0-9]+", row["version"]):
        raise ValueError("Unexpected version")
    return f"{route.split('/')[-1]}-{row['version']}.pdf"


def verify():
    """Recreate the deterministic archive from checked-in files and compare the pin."""
    paths = [Path("legal-release.json"), Path("generated/editions.json")]
    paths += [Path(f"generated/legal/{route}.html") for route in ROUTES]
    # A rollback can leave newer files on disk. Only indexed editions ship.
    history = json.loads(Path("generated/editions.json").read_bytes())
    if set(history) != ROUTES:
        raise ValueError("Unexpected documents")
    for route, rows in history.items():
        for row in rows:
            paths.append(Path("generated/pdf") / filename(route, row))
    output = io.BytesIO()
    with ZipFile(output, "w") as archive:
        for path in sorted(paths, key=lambda p: p.as_posix()):
            entry = ZipInfo(path.as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, path.read_bytes())
    if hashlib.sha256(output.getvalue()).hexdigest() != pin()["sha256"]:
        raise ValueError("Legal files differ from the pinned release. Run python3 legal_release.py.")


def update():
    data = pin()
    address = f"https://github.com/arcforgelabs/legal/releases/download/release-{data['commit']}/legal.zip"
    with urlopen(address, timeout=60) as response:
        raw = response.read()
    if hashlib.sha256(raw).hexdigest() != data["sha256"]:
        raise ValueError("Check the public legal release digest before importing")
    with ZipFile(io.BytesIO(raw)) as archive:
        files = {"legal-release.json", "generated/editions.json"}
        files.update(f"generated/legal/{route}.html" for route in ROUTES)
        history = json.loads(archive.read("generated/editions.json"))
        if set(history) != ROUTES:
            raise ValueError("Unexpected documents")
        for route, rows in history.items():
            for row in rows:
                files.add("generated/pdf/" + filename(route, row))
        if sorted(files) != sorted(archive.namelist()):
            raise ValueError("Unexpected files in the release")
        contents = {Path(name): archive.read(name) for name in files}
    for path, content in contents.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    verify()
    print("Verified release", data["commit"])


if __name__ == "__main__":
    update()

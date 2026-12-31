"""Form submissions handled by the site itself: POST /trial and POST /enquiry.

- /trial: free-trial applications from the homepage form.
- /enquiry: /message enquiries (sales, support, developer quotes, website
  enquiries), with the hidden routing fields the linking pages set, and the
  /setup offer form (offer=ai-office-setup, plus phone, business, staff, budget).

Local development only (serve.py). In production the Cloudflare Worker in
arcforgelabs/platform tofu/website handles both forms with the same fields
and limits, and stores leads in the D1 database `arcforge-website-leads`.

Every accepted submission is logged as one `<LOG_TAG> {json}` line
(`TRIAL_REQUEST` or `ENQUIRY`). When DATABASE_URL is set and psycopg is
installed, submissions are also stored in the form's table (`trial_requests`
or `enquiries`).

Bots are dropped silently (200 with nothing stored): a filled `website`
honeypot, or a `_timestamp` younger than MIN_FILL_SECONDS.
"""

import json
import os
import sys
import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from urllib.parse import parse_qs

MAX_BODY_BYTES = 20 * 1024
MIN_FILL_SECONDS = 3
RATE_LIMIT = 5
RATE_WINDOW_SECONDS = 3600

TRACKING_FIELDS = {
    "source_path": 300,
    "utm_source": 100,
    "utm_medium": 100,
    "utm_campaign": 100,
    "ref": 100,
}


@dataclass(frozen=True)
class FormSpec:
    name: str
    log_tag: str
    table: str
    text_fields: dict[str, int]
    required: tuple[str, ...]
    # Record fields copied into their own table columns (the rest live in payload).
    columns: tuple[str, ...]
    list_field: str | None = None


TRIAL = FormSpec(
    name="trial",
    log_tag="TRIAL_REQUEST",
    table="trial_requests",
    text_fields={
        "name": 120,
        "email": 200,
        "business": 200,
        "staff": 20,
        "job": 2000,
        "it_owner": 60,
        "budget": 60,
        "alternative": 60,
        **TRACKING_FIELDS,
    },
    required=("name", "email", "business", "staff", "job", "it_owner", "budget"),
    columns=("email", "business"),
    list_field="systems",
)

ENQUIRY = FormSpec(
    name="enquiry",
    log_tag="ENQUIRY",
    table="enquiries",
    text_fields={
        "name": 120,
        "email": 200,
        "topic": 40,
        "message": 5000,
        "offer": 60,
        "package": 100,
        "subject": 200,
        # Optional: the /setup offer landing page also sends these.
        "phone": 40,
        "business": 200,
        "staff": 20,
        "budget": 60,
        **TRACKING_FIELDS,
    },
    required=("name", "email", "message"),
    columns=("email", "topic"),
)

FORMS_BY_PATH = {"/trial": TRIAL, "/enquiry": ENQUIRY}

_rate: dict[tuple[str, str], deque] = defaultdict(deque)
_rate_lock = threading.Lock()
_tables_ready: set[str] = set()


class FormError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def parse_body(raw: bytes, content_type: str, list_field: str | None = None) -> dict:
    if "application/json" in content_type:
        data = json.loads(raw.decode("utf-8") or "{}")
        if not isinstance(data, dict):
            raise FormError(400, "Expected a JSON object.")
        return data
    form = parse_qs(raw.decode("utf-8"), keep_blank_values=True)
    data: dict = {key: values[0] for key, values in form.items() if key != list_field}
    if list_field:
        data[list_field] = form.get(list_field, [])
    return data


def is_spam(data: dict) -> bool:
    if str(data.get("website", "")).strip():
        return True
    try:
        started_ms = int(str(data.get("_timestamp", "0")) or 0)
    except ValueError:
        started_ms = 0
    return bool(started_ms) and time.time() - started_ms / 1000 < MIN_FILL_SECONDS


def clean(spec: FormSpec, data: dict) -> dict:
    """Return the stored record, or raise FormError. Returns {} for spam."""
    if is_spam(data):
        return {}

    record: dict = {key: str(data.get(key, "")).strip()[:limit] for key, limit in spec.text_fields.items()}
    if spec.list_field:
        items = data.get(spec.list_field, [])
        if isinstance(items, str):
            items = [items]
        record[spec.list_field] = [str(item).strip()[:40] for item in items if str(item).strip()][:12]

    missing = [key for key in spec.required if not record[key]]
    if missing:
        raise FormError(400, "Missing: " + ", ".join(missing))
    if "@" not in record["email"] or "." not in record["email"].split("@")[-1]:
        raise FormError(400, "Invalid email.")
    return record


def check_rate(spec: FormSpec, client_ip: str) -> None:
    now = time.time()
    with _rate_lock:
        bucket = _rate[(spec.name, client_ip)]
        while bucket and bucket[0] <= now - RATE_WINDOW_SECONDS:
            bucket.popleft()
        if len(bucket) >= RATE_LIMIT:
            raise FormError(429, "Too many requests.")
        bucket.append(now)


def store(spec: FormSpec, record: dict, client_ip: str, user_agent: str) -> None:
    entry = {**record, "client_ip": client_ip, "user_agent": user_agent[:300]}
    print(f"{spec.log_tag} " + json.dumps(entry, ensure_ascii=False), flush=True)

    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        return
    try:
        import psycopg  # pyright: ignore[reportMissingImports]
    except ImportError:
        print("form_intake: DATABASE_URL set but psycopg is not installed", file=sys.stderr, flush=True)
        return

    try:
        _insert(psycopg, database_url, spec, record, entry)
    except Exception as exc:  # the log line above already holds the lead
        print(f"form_intake: {spec.table} insert failed: {exc}", file=sys.stderr, flush=True)


def _insert(psycopg, database_url: str, spec: FormSpec, record: dict, entry: dict) -> None:
    # Table and column names come from the FormSpec constants above, never from input.
    columns = ", ".join(spec.columns)
    with psycopg.connect(database_url, connect_timeout=10) as conn:
        if spec.table not in _tables_ready:
            column_defs = "".join(f"{column} TEXT NOT NULL,\n" for column in spec.columns)
            conn.execute(
                f"""CREATE TABLE IF NOT EXISTS {spec.table} (
                    id BIGSERIAL PRIMARY KEY,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    {column_defs}payload JSONB NOT NULL
                )"""
            )
            _tables_ready.add(spec.table)
        placeholders = ", ".join(["%s"] * (len(spec.columns) + 1))
        conn.execute(
            f"INSERT INTO {spec.table} ({columns}, payload) VALUES ({placeholders})",
            (*(record[column] for column in spec.columns), json.dumps(entry, ensure_ascii=False)),
        )


def handle(spec: FormSpec, raw: bytes, content_type: str, client_ip: str, user_agent: str) -> None:
    """Validate and store one submission. Raises FormError on rejection."""
    if len(raw) > MAX_BODY_BYTES:
        raise FormError(413, "Too large.")
    try:
        data = parse_body(raw, content_type, spec.list_field)
    except (ValueError, UnicodeDecodeError):
        raise FormError(400, "Unreadable form data.")
    record = clean(spec, data)
    if not record:
        return
    check_rate(spec, client_ip)
    store(spec, record, client_ip, user_agent)

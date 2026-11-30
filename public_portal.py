"""Hardened Public Civic Web Portal Server (Citizens & Field Officials Only).

Architectural & Security Guarantees:
- Zero administrative routes, zero admin credentials, zero admin UI surface.
  All administrative paths (/admin, /sys-admin, /api/admin, etc.) and any
  direct raw file requests (*.txt, *.c, *.py, *.key) return 404 Not Found.
- Shared C-compatible pipe-delimited persistence on citizens.txt, officials.txt,
  grievances.txt (Dual Ticket ID 16-column format), history.txt, and append-only
  panchayat_records.txt under IO_LOCK.
- HttpOnly + SameSite=Strict random session tokens with 15-minute idle timeout.
- Strict RBAC scoping on every /api/* endpoint.
- Brute-force login rate limiting (5-minute lockout after 3 consecutive failures).
- Input sanitization stripping '|', CR/LF, '<', and '>' before disk storage.
- Defensive HTTP security headers on every response.
"""

from datetime import datetime
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import hmac
import json
import os
import secrets
import socket
import threading
import time

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
HOST = "127.0.0.1"
PORT = 8080

FILE_CITIZENS = os.path.join(BASE_DIR, "citizens.txt")
FILE_OFFICIALS = os.path.join(BASE_DIR, "officials.txt")
FILE_GRIEVANCES = os.path.join(BASE_DIR, "grievances.txt")
FILE_HISTORY = os.path.join(BASE_DIR, "history.txt")
FILE_MASTER_LOG = os.path.join(BASE_DIR, "panchayat_records.txt")

STATIC_ALLOWLIST = {
    "/": ("public_index.html", "text/html; charset=utf-8"),
    "/public_index.html": ("public_index.html", "text/html; charset=utf-8"),
    "/public_styles.css": ("public_styles.css", "text/css; charset=utf-8"),
    "/public_app.js": ("public_app.js", "application/javascript; charset=utf-8"),
}

VILLAGES = [
    "Block HQ",
    "Rampur",
    "Sitapur",
    "Gopalpur",
    "Krishnapur",
    "Balipur",
]

DEPARTMENTS = [
    "Water Supply",
    "Electricity",
    "Roads",
    "Sanitation",
    "Welfare Schemes",
]

PRIORITY_EMERGENCY = 75          # Priority >= 75% classifies problem as a Hazard
PRIORITY_NORMAL = 35
HAZARD_ESCALATION_THRESHOLD = 3  # Hazardous problems (>= 75%) auto-escalate at 3 days
ESCALATION_THRESHOLD = 7         # Standard problems (< 75%) auto-escalate at 7 days
MAX_JSON_BODY = 32768
SESSION_COOKIE = "rg_session"
SESSION_IDLE_TTL = 900          # 15 minutes
LOCKOUT_THRESHOLD = 3
LOCKOUT_DURATION = 300          # 5 minutes

IO_LOCK = threading.Lock()
AUTH_LOCK = threading.Lock()

SESSIONS = {}                   # token -> session dict
FAILED_ATTEMPTS = {}            # rate_key -> {"count": int, "locked_until": float}


def now_ts() -> str:
    """Return local timestamp string matching rural_grievance.c get_timestamp()."""
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def sanitize_text(value, max_len: int = 250) -> str:
    """Sanitize untrusted input against .txt delimiter injection, CRLF, and XSS tags."""
    if value is None:
        return ""
    cleaned = str(value)
    cleaned = cleaned.replace("|", "/")
    cleaned = cleaned.replace("\r", " ").replace("\n", " ")
    cleaned = cleaned.replace("<", "").replace(">", "")
    cleaned = cleaned.strip()
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].strip()
    return cleaned


def djb2_hash(text: str) -> int:
    """Compute unsigned 32-bit DJB2 hash matching rural_grievance.c hash_password()."""
    h = 5381
    for b in text.encode("utf-8", errors="ignore"):
        h = (((h << 5) + h) + b) & 0xFFFFFFFF
    return h


def verify_official_password(stored: str, candidate: str) -> bool:
    """Verify official credentials using DJB2 hash comparison."""
    cand_hash = str(djb2_hash(candidate))
    if stored.isdigit():
        return hmac.compare_digest(cand_hash, stored)
    stored_hash = str(djb2_hash(stored))
    return hmac.compare_digest(cand_hash, stored_hash)


def parse_ticket_number(raw) -> int:
    """Accept numeric ID or prefixed strings like CT-1001 or OFF-501."""
    if raw is None:
        return 0
    s = str(raw).strip().lstrip("#")
    up = s.upper()
    if up.startswith("CT-"):
        s = s[3:]
    elif up.startswith("CT"):
        s = s[2:]
    elif up.startswith("OFF-"):
        s = s[4:]
    elif up.startswith("OFF"):
        s = s[3:]
    return int(s) if s.isdigit() else 0


def parse_citizen_login_id(raw) -> str:
    """Normalize Citizen ID (e.g., 1, CTZ-1, #1) or Aadhaar string."""
    s = sanitize_text(raw, 24)
    up = s.upper()
    if up.startswith("CTZ-"):
        return s[4:].strip()
    if up.startswith("#"):
        return s[1:].strip()
    return s


# ═══════════════════════════════════════════════════════════════════════
# THREAD-SAFE C-COMPATIBLE .TXT STORAGE LAYER
# ═══════════════════════════════════════════════════════════════════════

def _read_citizens_unlocked():
    items = []
    nxt = 1
    if not os.path.exists(FILE_CITIZENS):
        return items, nxt
    with open(FILE_CITIZENS, "r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            s = line.rstrip("\r\n")
            if not s or s.startswith("#"):
                if s.startswith("# NEXT_CITIZEN_ID:"):
                    try:
                        nxt = max(nxt, int(s.split(":", 1)[1].strip()))
                    except ValueError:
                        pass
                continue
            parts = s.split("|")
            if len(parts) >= 5 and parts[0].isdigit():
                cid = int(parts[0])
                items.append({
                    "id": cid,
                    "aadhaar": parts[1],
                    "phone": parts[2],
                    "active": int(parts[3]) != 0,
                    "name": parts[4],
                })
                nxt = max(nxt, cid + 1)
    return items, nxt


def _write_citizens_unlocked(items, nxt: int):
    with open(FILE_CITIZENS, "w", encoding="utf-8") as fh:
        fh.write("# CITIZEN REGISTRY\n")
        fh.write(f"# NEXT_CITIZEN_ID: {nxt}\n")
        fh.write("# citizen_id|aadhaar|phone|active|name\n")
        for c in items:
            act = 1 if c.get("active", True) else 0
            fh.write(
                f"{int(c['id'])}|{sanitize_text(c['aadhaar'], 16)}|"
                f"{sanitize_text(c['phone'], 16)}|{act}|"
                f"{sanitize_text(c['name'], 60)}\n"
            )


def _read_officials_unlocked():
    items = []
    nxt = 101
    if not os.path.exists(FILE_OFFICIALS):
        return items, nxt
    with open(FILE_OFFICIALS, "r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            s = line.rstrip("\r\n")
            if not s or s.startswith("#"):
                if s.startswith("# NEXT_OFFICIAL_ID:"):
                    try:
                        nxt = max(nxt, int(s.split(":", 1)[1].strip()))
                    except ValueError:
                        pass
                continue
            parts = s.split("|")
            if len(parts) >= 6 and parts[0].isdigit():
                oid = int(parts[0])
                items.append({
                    "id": oid,
                    "username": parts[1],
                    "password": parts[2],
                    "dept_assigned": int(parts[3]),
                    "active": int(parts[4]) != 0,
                    "name": parts[5],
                })
                nxt = max(nxt, oid + 1)
    return items, nxt


def _read_grievances_unlocked():
    items = []
    nxt_ct = 1001
    nxt_off = 501
    is_dual = False
    if not os.path.exists(FILE_GRIEVANCES):
        return items, nxt_ct, nxt_off
    with open(FILE_GRIEVANCES, "r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            s = line.rstrip("\r\n")
            if not s or s.startswith("#"):
                if s.startswith("# NEXT_CITIZEN_TICKET_ID:"):
                    try:
                        nxt_ct = max(nxt_ct, int(s.split(":", 1)[1].strip()))
                    except ValueError:
                        pass
                elif s.startswith("# NEXT_OFFICIAL_CASE_ID:"):
                    try:
                        nxt_off = max(nxt_off, int(s.split(":", 1)[1].strip()))
                    except ValueError:
                        pass
                elif s.startswith("# NEXT_TICKET_ID:"):
                    try:
                        nxt_ct = max(nxt_ct, int(s.split(":", 1)[1].strip()))
                    except ValueError:
                        pass
                elif s.startswith("# citizen_ticket_id|official_ticket_id|"):
                    is_dual = True
                continue
            parts = s.split("|")
            if (is_dual and len(parts) >= 14) or len(parts) >= 16:
                ctid = int(parts[0])
                otid = int(parts[1])
                pri_val = int(parts[6])
                haz = pri_val >= PRIORITY_EMERGENCY
                sev = int(parts[16]) if len(parts) > 16 and parts[16].isdigit() else (100 if haz else 50)
                pop = int(parts[17]) if len(parts) > 17 and parts[17].isdigit() else (950 if haz else 150)
                rec = int(parts[18]) if len(parts) > 18 and parts[18].isdigit() else (2 if haz else 1)
                items.append({
                    "citizen_ticket_id": ctid,
                    "official_ticket_id": otid,
                    "citizen_id": int(parts[2]),
                    "village_id": int(parts[3]),
                    "dept_id": int(parts[4]),
                    "is_hazard": haz,
                    "priority": int(parts[6]),
                    "days_pending": int(parts[7]),
                    "assigned_official_id": int(parts[8]),
                    "status": parts[9],
                    "submitted_at": parts[10],
                    "resolved_at": parts[11],
                    "rating": int(parts[12]) if parts[12] else 0,
                    "description": parts[13],
                    "remarks": parts[14] if len(parts) > 14 else "",
                    "feedback": parts[15] if len(parts) > 15 else "",
                    "severity": sev,
                    "affected_population": pop,
                    "recurrence_count": rec,
                })
                nxt_ct = max(nxt_ct, ctid + 1)
                nxt_off = max(nxt_off, otid + 1)
            elif len(parts) >= 13:
                ctid = int(parts[0])
                otid = 500 + max(1, ctid - 1000)
                items.append({
                    "citizen_ticket_id": ctid,
                    "official_ticket_id": otid,
                    "citizen_id": int(parts[1]),
                    "village_id": int(parts[2]),
                    "dept_id": int(parts[3]),
                    "is_hazard": int(parts[4]) != 0,
                    "priority": int(parts[5]),
                    "days_pending": int(parts[6]),
                    "assigned_official_id": int(parts[7]),
                    "status": parts[8],
                    "submitted_at": parts[9],
                    "resolved_at": parts[10],
                    "rating": int(parts[11]) if parts[11] else 0,
                    "description": parts[12],
                    "remarks": parts[13] if len(parts) > 13 else "",
                    "feedback": parts[14] if len(parts) > 14 else "",
                })
                nxt_ct = max(nxt_ct, ctid + 1)
                nxt_off = max(nxt_off, otid + 1)
    return items, nxt_ct, nxt_off


def _write_grievances_unlocked(items, nxt_ct: int, nxt_off: int):
    with open(FILE_GRIEVANCES, "w", encoding="utf-8") as fh:
        fh.write("# GRIEVANCES DATABASE (Dual Ticket ID Architecture)\n")
        fh.write(f"# NEXT_CITIZEN_TICKET_ID: {nxt_ct}\n")
        fh.write(f"# NEXT_OFFICIAL_CASE_ID: {nxt_off}\n")
        fh.write(
            "# citizen_ticket_id|official_ticket_id|citizen_id|village_id|dept_id|"
            "is_hazard|priority|days_pending|assigned_official_id|status|"
            "submitted_at|resolved_at|rating|description|remarks|feedback|"
            "severity|affected_population|recurrence_count\n"
        )
        for g in items:
            haz = 1 if int(g.get("priority", 0)) >= PRIORITY_EMERGENCY else 0
            sev = int(g.get("severity") or (100 if haz else 50))
            pop = int(g.get("affected_population") or (950 if haz else 150))
            rec = int(g.get("recurrence_count") or (2 if haz else 1))
            fh.write(
                f"{int(g['citizen_ticket_id'])}|{int(g['official_ticket_id'])}|"
                f"{int(g['citizen_id'])}|{int(g['village_id'])}|{int(g['dept_id'])}|"
                f"{haz}|{int(g['priority'])}|"
                f"{int(g['days_pending'])}|{int(g.get('assigned_official_id', -1))}|"
                f"{sanitize_text(g['status'], 80)}|"
                f"{sanitize_text(g.get('submitted_at', ''), 26)}|"
                f"{sanitize_text(g.get('resolved_at', ''), 26)}|"
                f"{int(g.get('rating', 0))}|"
                f"{sanitize_text(g.get('description', ''), 300)}|"
                f"{sanitize_text(g.get('remarks', ''), 200)}|"
                f"{sanitize_text(g.get('feedback', ''), 200)}|"
                f"{sev}|{pop}|{rec}\n"
            )


def _read_history_unlocked():
    items = []
    if not os.path.exists(FILE_HISTORY):
        return items
    with open(FILE_HISTORY, "r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            s = line.rstrip("\r\n")
            if not s or s.startswith("#"):
                continue
            parts = s.split("|")
            if len(parts) >= 4 and parts[0].isdigit():
                items.append({
                    "ticket_id": int(parts[0]),
                    "action": parts[1],
                    "actor": parts[2],
                    "timestamp": parts[3],
                })
    return items


def _prepend_history_unlocked(ref_id: int, action: str, actor: str, ts: str):
    existing = _read_history_unlocked()
    entry = {
        "ticket_id": int(ref_id),
        "action": sanitize_text(action, 80),
        "actor": sanitize_text(actor, 60),
        "timestamp": sanitize_text(ts, 26),
    }
    entries = [entry] + existing
    with open(FILE_HISTORY, "w", encoding="utf-8") as fh:
        fh.write("# ACTION / AUDIT HISTORY LOG (Most recent on top)\n")
        fh.write("# ticket_id|action|actor|timestamp\n")
        for h in entries:
            fh.write(f"{h['ticket_id']}|{h['action']}|{h['actor']}|{h['timestamp']}\n")


MASTER_LOG_HEADER = (
    "# ============================================================================\n"
    "# RURAL PUBLIC SERVICE REQUEST & GRIEVANCE MANAGEMENT SYSTEM\n"
    "# Master Append-Only Record Ledger (panchayat_records.txt)\n"
    "# Format: TIMESTAMP | SOURCE | RECORD_TYPE | ID | ACTOR | DETAILS\n"
    "# Note  : New actions and records are strictly appended; prior lines persist.\n"
    "# ============================================================================\n"
)


def _append_master_record_unlocked(record_type: str, ref_id: int, actor: str, details: str, ts: str = ""):
    """Append an immutable chronological ledger line to panchayat_records.txt."""
    needs_header = not os.path.exists(FILE_MASTER_LOG) or os.path.getsize(FILE_MASTER_LOG) == 0
    stamp = sanitize_text(ts or now_ts(), 26)
    rtype = sanitize_text(record_type or "RECORD", 24)
    safe_actor = sanitize_text(actor or "System", 60)
    safe_details = sanitize_text(details or "", 400)
    with open(FILE_MASTER_LOG, "a", encoding="utf-8") as fh:
        if needs_header:
            fh.write(MASTER_LOG_HEADER)
        fh.write(
            f"{stamp} | {'PUBLIC':<8} | {rtype:<18} | #{str(int(ref_id)):<6} | {safe_actor:<18} | {safe_details}\n"
        )


# ═══════════════════════════════════════════════════════════════════════
# SESSION & BRUTE-FORCE RATE LIMITER
# ═══════════════════════════════════════════════════════════════════════

def _check_rate_limit(client_ip: str, role: str, account_key: str):
    """Return remaining lockout seconds (>0) if locked, else 0."""
    now = time.monotonic()
    keys = [f"ip:{client_ip}:{role}"]
    if account_key:
        keys.append(f"acct:{client_ip}:{role}:{account_key}")
    with AUTH_LOCK:
        stale = [k for k, v in FAILED_ATTEMPTS.items()
                 if v["locked_until"] and now >= v["locked_until"] + 60]
        for k in stale:
            del FAILED_ATTEMPTS[k]
        max_rem = 0
        for key in keys:
            rec = FAILED_ATTEMPTS.get(key)
            if rec and rec["locked_until"] > now:
                max_rem = max(max_rem, int(rec["locked_until"] - now) + 1)
        return max_rem


def _record_login_failure(client_ip: str, role: str, account_key: str):
    now = time.monotonic()
    keys = [f"ip:{client_ip}:{role}"]
    if account_key:
        keys.append(f"acct:{client_ip}:{role}:{account_key}")
    with AUTH_LOCK:
        attempts_used = 0
        locked_for = 0
        for key in keys:
            rec = FAILED_ATTEMPTS.setdefault(key, {"count": 0, "locked_until": 0.0})
            if rec["locked_until"] and now >= rec["locked_until"]:
                rec["count"] = 0
                rec["locked_until"] = 0.0
            rec["count"] += 1
            attempts_used = max(attempts_used, rec["count"])
            if rec["count"] >= LOCKOUT_THRESHOLD:
                rec["locked_until"] = now + LOCKOUT_DURATION
                locked_for = LOCKOUT_DURATION
        return attempts_used, locked_for


def _clear_login_failures(client_ip: str, role: str, account_key: str):
    keys = [f"ip:{client_ip}:{role}"]
    if account_key:
        keys.append(f"acct:{client_ip}:{role}:{account_key}")
    with AUTH_LOCK:
        for key in keys:
            FAILED_ATTEMPTS.pop(key, None)


def _create_session(payload: dict) -> str:
    token = secrets.token_hex(32)
    now = time.monotonic()
    data = dict(payload)
    data["last_seen"] = now
    with AUTH_LOCK:
        expired = [t for t, s in SESSIONS.items() if (now - s["last_seen"]) > SESSION_IDLE_TTL]
        for t in expired:
            del SESSIONS[t]
        SESSIONS[token] = data
    return token


def _get_session(token: str):
    if not token:
        return None
    now = time.monotonic()
    with AUTH_LOCK:
        sess = SESSIONS.get(token)
        if not sess:
            return None
        if (now - sess["last_seen"]) > SESSION_IDLE_TTL:
            del SESSIONS[token]
            return None
        sess["last_seen"] = now
        return dict(sess)


def _revoke_session(token: str):
    if not token:
        return
    with AUTH_LOCK:
        SESSIONS.pop(token, None)


# ═══════════════════════════════════════════════════════════════════════
# DUAL TICKET ID HELPERS
# ═══════════════════════════════════════════════════════════════════════

def _build_citizen_ticket_view(g, all_grievances):
    otid = g["official_ticket_id"]
    pet_count = sum(1 for row in all_grievances if row["official_ticket_id"] == otid)
    pri = int(g["priority"])
    is_haz = pri >= PRIORITY_EMERGENCY
    sev = _normalize_severity(g.get("severity"), is_haz)
    pop = int(g.get("affected_population") or (950 if is_haz else 150))
    rec = max(pet_count, int(g.get("recurrence_count") or 1))
    return {
        "citizen_ticket_id": g["citizen_ticket_id"],
        "official_ticket_id": otid,
        "village_id": g["village_id"],
        "village": VILLAGES[g["village_id"]] if 0 <= g["village_id"] < len(VILLAGES) else "Unknown",
        "dept_id": g["dept_id"],
        "department": DEPARTMENTS[g["dept_id"]] if 0 <= g["dept_id"] < len(DEPARTMENTS) else "Unknown",
        "is_hazard": is_haz,
        "severity": sev,
        "affected_population": pop,
        "recurrence_count": rec,
        "priority": pri,
        "days_pending": g["days_pending"],
        "status": g["status"],
        "description": g["description"],
        "remarks": g["remarks"],
        "submitted_at": g["submitted_at"],
        "resolved_at": g["resolved_at"],
        "rating": g["rating"],
        "feedback": g["feedback"],
        "petitioner_count": pet_count,
    }


def _citizen_profile_dict(cit: dict) -> dict:
    phone = cit.get("phone", "")
    return {
        "citizen_id": cit["id"],
        "name": cit["name"],
        "active": bool(cit.get("active", True)),
        "phone_masked": f"XXXXXX{phone[-4:]}" if len(phone) >= 4 else "Verified",
    }


def _normalize_severity(raw, is_hazard: bool = False) -> int:
    try:
        n = int(raw)
    except (TypeError, ValueError):
        n = 0
    if n in (25, 50, 75, 100):
        return n
    return 100 if is_hazard else 50


def _compute_priority_score(severity: int, affected_pop: int, recurrence_cnt: int, elapsed_days: int) -> int:
    sev = _normalize_severity(severity, False)
    imp = min(100.0, max(0.0, float(affected_pop) / 10.0))
    rec = min(100.0, max(1.0, float(recurrence_cnt)) * 25.0)
    wait = min(100.0, max(0.0, float(elapsed_days)) * 5.0)
    score = (0.40 * sev) + (0.30 * imp) + (0.15 * rec) + (0.15 * wait)
    return max(0, min(100, int(score + 0.5)))


def _recompute_active_case_priority(items, otid: int):
    active = [g for g in items if g["official_ticket_id"] == otid and g["status"] != "Resolved"]
    if not active:
        return
    max_sev = max(_normalize_severity(g.get("severity"), bool(g.get("is_hazard"))) for g in active)
    max_pop = max(int(g.get("affected_population") or (950 if g.get("is_hazard") else 150)) for g in active)
    max_rec = max(len(active), max(int(g.get("recurrence_count") or 1) for g in active))
    max_days = max(int(g.get("days_pending") or 0) for g in active)
    score = _compute_priority_score(max_sev, max_pop, max_rec, max_days)
    is_haz = score >= PRIORITY_EMERGENCY
    for g in active:
        g["priority"] = score
        g["is_hazard"] = is_haz


def _build_unresolved_escalated_cases(grievances, filter_fn=None):
    """Aggregate strictly unresolved Escalated cases sorted by priority descending (Zero PII)."""
    grouped = {}
    for g in grievances:
        if g.get("status") != "Escalated":
            continue
        if filter_fn and not filter_fn(g):
            continue
        otid = int(g["official_ticket_id"])
        pri = int(g.get("priority") or 0)
        is_haz = pri >= PRIORITY_EMERGENCY
        sev = _normalize_severity(g.get("severity"), is_haz)
        pop = int(g.get("affected_population") or (950 if is_haz else 150))
        rec = int(g.get("recurrence_count") or 1)
        days = int(g.get("days_pending") or 0)
        bucket = grouped.get(otid)
        if not bucket:
            grouped[otid] = {
                "official_ticket_id": otid,
                "linked_ticket_ids": [int(g["citizen_ticket_id"])],
                "village_id": g["village_id"],
                "village": VILLAGES[g["village_id"]] if 0 <= g["village_id"] < len(VILLAGES) else "Unknown",
                "dept_id": g["dept_id"],
                "department": DEPARTMENTS[g["dept_id"]] if 0 <= g["dept_id"] < len(DEPARTMENTS) else "Unknown",
                "priority": pri,
                "is_hazard": is_haz,
                "severity": sev,
                "affected_population": pop,
                "recurrence_count": rec,
                "petitioner_count": 1,
                "days_pending": days,
                "status": "Escalated",
                "remarks": g.get("remarks") or g.get("description") or "",
            }
        else:
            ctid = int(g["citizen_ticket_id"])
            if ctid not in bucket["linked_ticket_ids"]:
                bucket["linked_ticket_ids"].append(ctid)
            bucket["priority"] = max(bucket["priority"], pri)
            bucket["is_hazard"] = bucket["priority"] >= PRIORITY_EMERGENCY
            bucket["severity"] = max(bucket["severity"], sev)
            bucket["affected_population"] = max(bucket["affected_population"], pop)
            bucket["petitioner_count"] = len(bucket["linked_ticket_ids"])
            bucket["recurrence_count"] = max(bucket["recurrence_count"], rec, bucket["petitioner_count"])
            bucket["days_pending"] = max(bucket["days_pending"], days)
            if g.get("remarks"):
                bucket["remarks"] = g["remarks"]

    return sorted(
        grouped.values(),
        key=lambda c: (c["priority"], c["petitioner_count"], c["days_pending"], -c["official_ticket_id"]),
        reverse=True,
    )


# ═══════════════════════════════════════════════════════════════════════
# HTTP REQUEST HANDLER
# ═══════════════════════════════════════════════════════════════════════

class PublicPortalHandler(BaseHTTPRequestHandler):
    """Hardened Citizens & Officials Web Handler (Zero Admin Endpoints)."""

    server_version = "CivicPortal"
    sys_version = ""

    def log_message(self, format, *args):
        """Suppress noisy default stderr logging."""
        return

    def _send_security_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", "default-src 'self'")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")

    def _drain_unread_body(self):
        """Consume bounded request body before error responses so HTTP/1.1 never resets TCP."""
        if getattr(self, "_body_drained", False):
            return
        self._body_drained = True
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if 0 < length <= MAX_JSON_BODY:
            try:
                self.rfile.read(length)
            except OSError:
                pass
        elif length > MAX_JSON_BODY:
            self.close_connection = True

    def _send_json(self, code: int, payload: dict, cookie_header: str = None, allow_public_cors: bool = False):
        if self.command == "POST":
            self._drain_unread_body()
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._send_security_headers()
        if allow_public_cors:
            self.send_header("Access-Control-Allow-Origin", "*")
        if cookie_header:
            self.send_header("Set-Cookie", cookie_header)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_not_found(self):
        self._send_json(404, {"error": "Not found"})

    def _read_cookie_token(self) -> str:
        raw = self.headers.get("Cookie", "")
        if not raw:
            return ""
        c = cookies.SimpleCookie()
        try:
            c.load(raw)
        except cookies.CookieError:
            return ""
        m = c.get(SESSION_COOKIE)
        return m.value if m else ""

    def _session_cookie(self, token: str, clear: bool = False) -> str:
        if clear:
            return f"{SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
        return (
            f"{SESSION_COOKIE}={token}; HttpOnly; SameSite=Strict; "
            f"Path=/; Max-Age={SESSION_IDLE_TTL}"
        )

    def _require_role(self, required_role: str = None):
        token = self._read_cookie_token()
        sess = _get_session(token)
        if not sess:
            self._send_json(
                401,
                {"error": "Session missing or expired. Please sign in again."},
                cookie_header=self._session_cookie("", clear=True),
            )
            return None
        if required_role and sess.get("role") != required_role:
            self._send_json(403, {"error": "Forbidden: insufficient role permissions."})
            return None
        return sess

    def _require_active_citizen(self):
        sess = self._require_role("citizen")
        if not sess:
            return None
        with IO_LOCK:
            citizens, _ = _read_citizens_unlocked()
        cit = next((c for c in citizens if c["id"] == sess["citizen_id"]), None)
        if not cit or not cit.get("active", True):
            self._send_json(
                403,
                {"error": "Your citizen profile is currently deactivated. Please activate your account in your profile first."},
            )
            return None
        return sess

    def _read_json_body(self):
        self._body_drained = False
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if ctype != "application/json":
            self._send_json(415, {"error": "Content-Type must be application/json"})
            return None
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Invalid Content-Length"})
            return None
        if length <= 0 or length > MAX_JSON_BODY:
            self._send_json(400, {"error": "Request payload empty or too large"})
            return None
        raw = self.rfile.read(length)
        self._body_drained = True
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": "Malformed JSON payload"})
            return None
        if not isinstance(data, dict):
            self._send_json(400, {"error": "JSON object expected"})
            return None
        return data

    # ── HTTP GET ────────────────────────────────────────────────────────
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        # Static allowlist ONLY (reject raw .txt, .c, .py, .key, /admin, etc. with 404)
        if path in STATIC_ALLOWLIST:
            fname, mime = STATIC_ALLOWLIST[path]
            fpath = os.path.join(BASE_DIR, fname)
            if not os.path.isfile(fpath):
                self._send_not_found()
                return
            with open(fpath, "rb") as fh:
                data = fh.read()
            self.send_response(200)
            self._send_security_headers()
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return

        if path == "/api/meta":
            with IO_LOCK:
                grievances, _, _ = _read_grievances_unlocked()
                citizens, _ = _read_citizens_unlocked()
            active_otids = {g["official_ticket_id"] for g in grievances if g["status"] != "Resolved"}
            pend_cnt = sum(1 for g in grievances if g["status"] == "Pending")
            inp_cnt = sum(1 for g in grievances if g["status"] == "In Progress")
            esc_cnt = sum(1 for g in grievances if g["status"] == "Escalated")
            resolved_cnt = sum(1 for g in grievances if g["status"] == "Resolved")

            dept_summary = [
                {"total": 0, "pending": 0, "in_progress": 0, "escalated": 0, "resolved": 0, "_rsum": 0, "_rcnt": 0}
                for _ in DEPARTMENTS
            ]
            village_summary = [{"total": 0, "active": 0} for _ in VILLAGES]

            for g in grievances:
                d = g["dept_id"]
                v = g["village_id"]
                if 0 <= d < len(DEPARTMENTS):
                    ds = dept_summary[d]
                    ds["total"] += 1
                    if g["status"] == "Pending":
                        ds["pending"] += 1
                    elif g["status"] == "In Progress":
                        ds["in_progress"] += 1
                    elif g["status"] == "Escalated":
                        ds["escalated"] += 1
                    elif g["status"] == "Resolved":
                        ds["resolved"] += 1
                        if g["rating"] > 0:
                            ds["_rsum"] += g["rating"]
                            ds["_rcnt"] += 1
                if 0 <= v < len(VILLAGES):
                    vs = village_summary[v]
                    vs["total"] += 1
                    if g["status"] != "Resolved":
                        vs["active"] += 1

            for ds in dept_summary:
                rcnt = ds.pop("_rcnt")
                rsum = ds.pop("_rsum")
                ds["avg_rating"] = round(rsum / rcnt, 1) if rcnt > 0 else 0

            self._send_json(200, {
                "villages": VILLAGES,
                "departments": DEPARTMENTS,
                "hazard_threshold": PRIORITY_EMERGENCY,
                "hazard_escalation_days": HAZARD_ESCALATION_THRESHOLD,
                "standard_escalation_days": ESCALATION_THRESHOLD,
                "stats": {
                    "total_tickets": len(grievances),
                    "pending": pend_cnt,
                    "in_progress": inp_cnt,
                    "escalated": esc_cnt,
                    "resolved_tickets": resolved_cnt,
                    "citizens": len(citizens),
                    "active_cases": len(active_otids),
                    "total_reports": len(grievances),
                },
                "dept_summary": dept_summary,
                "village_summary": village_summary,
                "escalated_cases": _build_unresolved_escalated_cases(grievances),
            }, allow_public_cors=True)
            return

        if path == "/api/session":
            token = self._read_cookie_token()
            sess = _get_session(token)
            if not sess:
                self._send_json(200, {"authenticated": False})
                return
            user_info = {"role": sess["role"], "name": sess["name"]}
            if sess["role"] == "citizen":
                with IO_LOCK:
                    citizens, _ = _read_citizens_unlocked()
                cit = next((c for c in citizens if c["id"] == sess["citizen_id"]), None)
                if cit:
                    user_info.update(_citizen_profile_dict(cit))
                else:
                    user_info["citizen_id"] = sess["citizen_id"]
                    user_info["active"] = False
                    user_info["phone_masked"] = (
                        f"XXXXXX{sess['phone'][-4:]}" if len(sess.get("phone", "")) >= 4 else "Verified"
                    )
            else:
                user_info["official_id"] = sess["official_id"]
                user_info["dept_assigned"] = sess["dept_assigned"]
                user_info["department"] = (
                    "All Departments"
                    if sess["dept_assigned"] == -1
                    else DEPARTMENTS[sess["dept_assigned"]]
                )
            self._send_json(200, {"authenticated": True, "user": user_info})
            return

        if path == "/api/citizen/grievances":
            sess = self._require_role("citizen")
            if not sess:
                return
            with IO_LOCK:
                grievances, _, _ = _read_grievances_unlocked()
            cid = sess["citizen_id"]
            mine = [_build_citizen_ticket_view(g, grievances) for g in grievances if g["citizen_id"] == cid]
            self._send_json(200, {"tickets": mine})
            return

        if path == "/api/citizen/track":
            sess = self._require_role("citizen")
            if not sess:
                return
            qs = parse_qs(parsed.query)
            raw_id = (qs.get("id") or [""])[0]
            tid = parse_ticket_number(raw_id)
            if tid <= 0:
                self._send_json(400, {"error": "Provide a valid Citizen Ticket ID (e.g., CT-1001 or 1001)."})
                return
            with IO_LOCK:
                grievances, _, _ = _read_grievances_unlocked()
            match = next((g for g in grievances if g["citizen_ticket_id"] == tid), None)
            if not match:
                self._send_json(404, {"error": f"Citizen Ticket CT-{tid} not found."})
                return
            if match["citizen_id"] != sess["citizen_id"]:
                self._send_json(403, {"error": "Forbidden: you can only inspect your own submitted tickets."})
                return
            self._send_json(200, {"ticket": _build_citizen_ticket_view(match, grievances)})
            return

        if path == "/api/official/cases":
            sess = self._require_role("official")
            if not sess:
                return
            scope_dept = sess["dept_assigned"]
            with IO_LOCK:
                grievances, _, _ = _read_grievances_unlocked()
                citizens, _ = _read_citizens_unlocked()
                history = _read_history_unlocked()

            cit_map = {c["id"]: c for c in citizens}
            dept_rows = [
                g for g in grievances
                if scope_dept == -1 or g["dept_id"] == scope_dept
            ]

            grouped = {}
            resolved_list = []
            dept_ticket_ids = set()

            for g in dept_rows:
                otid = g["official_ticket_id"]
                dept_ticket_ids.add(g["citizen_ticket_id"])
                dept_ticket_ids.add(otid)
                cit = cit_map.get(g["citizen_id"], {})
                c_entry = {
                    "citizen_ticket_id": g["citizen_ticket_id"],
                    "citizen_name": cit.get("name", f"Citizen #{g['citizen_id']}"),
                    "citizen_phone": cit.get("phone", "N/A"),
                    "is_hazard": bool(g["is_hazard"]),
                    "days_pending": g["days_pending"],
                    "description": g["description"],
                    "submitted_at": g["submitted_at"],
                    "rating": g["rating"],
                    "feedback": g["feedback"],
                }
                if g["status"] == "Resolved":
                    resolved_list.append({
                        **c_entry,
                        "official_ticket_id": otid,
                        "village": VILLAGES[g["village_id"]],
                        "department": DEPARTMENTS[g["dept_id"]],
                        "resolved_at": g["resolved_at"],
                        "remarks": g["remarks"],
                    })
                else:
                    pri_val = int(g["priority"])
                    is_haz = pri_val >= PRIORITY_EMERGENCY
                    sev_val = _normalize_severity(g.get("severity"), is_haz)
                    pop_val = int(g.get("affected_population") or (950 if is_haz else 150))
                    rec_val = int(g.get("recurrence_count") or 1)
                    bucket = grouped.setdefault(otid, {
                        "official_ticket_id": otid,
                        "linked_ticket_ids": [],
                        "village_id": g["village_id"],
                        "village": VILLAGES[g["village_id"]],
                        "dept_id": g["dept_id"],
                        "department": DEPARTMENTS[g["dept_id"]],
                        "is_hazard": is_haz,
                        "severity": sev_val,
                        "affected_population": pop_val,
                        "recurrence_count": rec_val,
                        "priority": pri_val,
                        "days_pending": g["days_pending"],
                        "status": g["status"],
                        "remarks": g["remarks"],
                        "petitioner_count": 0,
                        "linked_tickets": [],
                    })
                    bucket["petitioner_count"] += 1
                    ctid = int(g["citizen_ticket_id"])
                    if ctid not in bucket["linked_ticket_ids"]:
                        bucket["linked_ticket_ids"].append(ctid)
                    bucket["priority"] = max(bucket["priority"], pri_val)
                    bucket["is_hazard"] = bucket["priority"] >= PRIORITY_EMERGENCY
                    bucket["severity"] = max(bucket["severity"], sev_val)
                    bucket["affected_population"] = max(bucket["affected_population"], pop_val)
                    bucket["recurrence_count"] = max(bucket["recurrence_count"], rec_val, bucket["petitioner_count"])
                    bucket["days_pending"] = max(bucket["days_pending"], g["days_pending"])
                    if g["remarks"] and not bucket["remarks"]:
                        bucket["remarks"] = g["remarks"]
                    bucket["linked_tickets"].append(c_entry)

            active_cases = sorted(
                grouped.values(),
                key=lambda c: (c["priority"], c["petitioner_count"], c["days_pending"]),
                reverse=True,
            )
            escalated_cases = _build_unresolved_escalated_cases(
                grievances,
                lambda row: sess["dept_assigned"] == -1 or row["dept_id"] == sess["dept_assigned"],
            )
            scoped_hist = [h for h in history if h["ticket_id"] in dept_ticket_ids][:30]
            self._send_json(200, {
                "active_cases": active_cases,
                "escalated_cases": escalated_cases,
                "resolved_tickets": resolved_list,
                "history": scoped_hist,
            })
            return

        self._send_not_found()

    # ── HTTP POST ───────────────────────────────────────────────────────
    def do_POST(self):
        self._body_drained = False
        parsed = urlparse(self.path)
        path = parsed.path

        # Explicit early 404 for unknown / non-allowlisted endpoints (never leak admin presence)
        allowed_posts = {
            "/api/auth/citizen/register",
            "/api/auth/citizen/login",
            "/api/auth/official/login",
            "/api/auth/logout",
            "/api/citizen/toggle-status",
            "/api/citizen/submit",
            "/api/citizen/reopen",
            "/api/citizen/feedback",
            "/api/official/update",
        }
        if path not in allowed_posts:
            self._send_not_found()
            return

        if path == "/api/auth/logout":
            token = self._read_cookie_token()
            _revoke_session(token)
            self._send_json(
                200,
                {"ok": True},
                cookie_header=self._session_cookie("", clear=True),
            )
            return

        data = self._read_json_body()
        if data is None:
            return

        client_ip = self.client_address[0] if self.client_address else "unknown"

        if path == "/api/auth/citizen/register":
            name = sanitize_text(data.get("name"), 60)
            aadhaar = sanitize_text(data.get("aadhaar"), 16)
            phone = sanitize_text(data.get("phone"), 16)
            if len(name) < 2 or len(aadhaar) < 8 or len(phone) < 8:
                self._send_json(400, {"error": "Provide a valid Name, Aadhaar, and Phone Number."})
                return
            with IO_LOCK:
                citizens, nxt_cit = _read_citizens_unlocked()
                if any(c["aadhaar"] == aadhaar for c in citizens):
                    self._send_json(409, {"error": "Aadhaar is already registered. Please sign in."})
                    return
                new_cit = {
                    "id": nxt_cit,
                    "aadhaar": aadhaar,
                    "phone": phone,
                    "active": True,
                    "name": name,
                }
                citizens.append(new_cit)
                _write_citizens_unlocked(citizens, nxt_cit + 1)
                _append_master_record_unlocked(
                    "CITIZEN_REGISTER",
                    new_cit["id"],
                    name,
                    f"Name: {name}; Aadhaar: {aadhaar}; Phone: {phone}; Status: Active",
                )

            token = _create_session({
                "role": "citizen",
                "citizen_id": new_cit["id"],
                "name": new_cit["name"],
                "phone": new_cit["phone"],
            })
            self._send_json(
                201,
                {
                    "ok": True,
                    "citizen": _citizen_profile_dict(new_cit),
                },
                cookie_header=self._session_cookie(token),
            )
            return

        if path == "/api/auth/citizen/login":
            ident = parse_citizen_login_id(data.get("identifier"))
            phone = sanitize_text(data.get("phone"), 16)
            rem = _check_rate_limit(client_ip, "citizen", ident)
            if rem > 0:
                self._send_json(
                    429,
                    {"error": f"Too many failed login attempts. Try again in {rem} seconds."},
                )
                return

            with IO_LOCK:
                citizens, _ = _read_citizens_unlocked()

            matched = None
            for c in citizens:
                id_match = (ident.isdigit() and c["id"] == int(ident)) or hmac.compare_digest(c["aadhaar"], ident)
                if id_match and hmac.compare_digest(c["phone"], phone):
                    matched = c
                    break

            if not matched:
                cnt, locked_for = _record_login_failure(client_ip, "citizen", ident)
                if locked_for > 0:
                    self._send_json(
                        429,
                        {"error": "Account temporarily locked for 5 minutes after 3 failed attempts."},
                    )
                else:
                    self._send_json(
                        401,
                        {"error": f"Invalid Citizen credentials ({cnt}/{LOCKOUT_THRESHOLD} attempts)."},
                    )
                return

            _clear_login_failures(client_ip, "citizen", ident)
            token = _create_session({
                "role": "citizen",
                "citizen_id": matched["id"],
                "name": matched["name"],
                "phone": matched["phone"],
            })
            self._send_json(
                200,
                {"ok": True, "citizen": _citizen_profile_dict(matched)},
                cookie_header=self._session_cookie(token),
            )
            return

        if path == "/api/auth/official/login":
            username = sanitize_text(data.get("username"), 60)
            password = sanitize_text(data.get("password"), 60)
            rem = _check_rate_limit(client_ip, "official", username)
            if rem > 0:
                self._send_json(
                    429,
                    {"error": f"Too many failed official login attempts. Try again in {rem} seconds."},
                )
                return

            with IO_LOCK:
                officials, _ = _read_officials_unlocked()

            matched = None
            for o in officials:
                if o["active"] and hmac.compare_digest(o["username"], username):
                    if verify_official_password(o["password"], password):
                        matched = o
                    break

            if not matched:
                cnt, locked_for = _record_login_failure(client_ip, "official", username)
                if locked_for > 0:
                    self._send_json(
                        429,
                        {"error": "Login temporarily locked for 5 minutes after 3 consecutive failures."},
                    )
                else:
                    self._send_json(
                        401,
                        {"error": f"Invalid official credentials ({cnt}/{LOCKOUT_THRESHOLD} attempts)."},
                    )
                return

            _clear_login_failures(client_ip, "official", username)
            token = _create_session({
                "role": "official",
                "official_id": matched["id"],
                "name": matched["name"],
                "dept_assigned": matched["dept_assigned"],
            })
            self._send_json(
                200,
                {
                    "ok": True,
                    "official": {
                        "official_id": matched["id"],
                        "name": matched["name"],
                        "dept_assigned": matched["dept_assigned"],
                        "department": (
                            "All Departments"
                            if matched["dept_assigned"] == -1
                            else DEPARTMENTS[matched["dept_assigned"]]
                        ),
                    },
                },
                cookie_header=self._session_cookie(token),
            )
            return

        if path == "/api/citizen/toggle-status":
            sess = self._require_role("citizen")
            if not sess:
                return
            with IO_LOCK:
                citizens, nxt_cit = _read_citizens_unlocked()
                target = next((c for c in citizens if c["id"] == sess["citizen_id"]), None)
                if not target:
                    self._send_json(404, {"error": "Citizen profile not found."})
                    return
                desired = data.get("active")
                new_active = bool(desired) if isinstance(desired, bool) else (not bool(target.get("active", True)))
                target["active"] = new_active
                _write_citizens_unlocked(citizens, nxt_cit)
                ts_tog = now_ts()
                verb = "Reactivated" if new_active else "Deactivated"
                _prepend_history_unlocked(
                    target["id"],
                    f"Citizen #{target['id']} {verb} by Citizen",
                    target["name"],
                    ts_tog,
                )
                _append_master_record_unlocked(
                    "CITIZEN_REACTIVATE" if new_active else "CITIZEN_DEACTIVATE",
                    target["id"],
                    target["name"],
                    f"Citizen {target['name']} {verb.lower()} self profile",
                    ts_tog,
                )
                profile = _citizen_profile_dict(target)

            self._send_json(200, {"ok": True, "citizen": profile})
            return

        if path == "/api/citizen/submit":
            sess = self._require_active_citizen()
            if not sess:
                return
            try:
                vid = int(data.get("village_id"))
                did = int(data.get("dept_id"))
            except (TypeError, ValueError):
                self._send_json(400, {"error": "Invalid village or department index."})
                return
            if not (1 <= vid < len(VILLAGES)) or not (0 <= did < len(DEPARTMENTS)):
                self._send_json(400, {"error": "Village or department selection out of range."})
                return

            desc = sanitize_text(data.get("description"), 300)
            if len(desc) < 5:
                self._send_json(400, {"error": "Please enter a clearer issue description (min 5 chars)."})
                return
            is_hazard_req = bool(data.get("is_hazard", False))
            severity = _normalize_severity(data.get("severity"), is_hazard_req)
            try:
                affected_pop = max(1, min(100000, int(data.get("affected_population") or (950 if (severity >= 100 or is_hazard_req) else 150))))
            except (TypeError, ValueError):
                affected_pop = 950 if (severity >= 100 or is_hazard_req) else 150
            try:
                recurrence_cnt = max(1, min(100, int(data.get("recurrence_count") or 1)))
            except (TypeError, ValueError):
                recurrence_cnt = 1

            with IO_LOCK:
                grievances, nxt_ct, nxt_off = _read_grievances_unlocked()
                # Tier 1: Same-Citizen Duplicate Rejection
                dup = next(
                    (
                        g for g in grievances
                        if g["citizen_id"] == sess["citizen_id"]
                        and g["village_id"] == vid
                        and g["dept_id"] == did
                        and g["status"] != "Resolved"
                    ),
                    None,
                )
                if dup:
                    self._send_json(409, {
                        "error": (
                            f"Duplicate rejected: you already have open Citizen Ticket "
                            f"CT-{dup['citizen_ticket_id']} (Official Case OFF-{dup['official_ticket_id']})."
                        ),
                        "existing_citizen_ticket_id": dup["citizen_ticket_id"],
                        "existing_official_ticket_id": dup["official_ticket_id"],
                    })
                    return

                # Tier 2: Different Citizen -> Link to Active Official Case if open
                active_case = next(
                    (
                        g for g in grievances
                        if g["village_id"] == vid and g["dept_id"] == did and g["status"] != "Resolved"
                    ),
                    None,
                )

                ctid = nxt_ct
                nxt_ct += 1
                linked_mode = active_case is not None
                if linked_mode:
                    otid = active_case["official_ticket_id"]
                    status = active_case["status"]
                    remarks = active_case["remarks"]
                    aoid = active_case["assigned_official_id"]
                else:
                    otid = nxt_off
                    nxt_off += 1
                    status = "Pending"
                    remarks = ""
                    aoid = -1
                pri = _compute_priority_score(severity, affected_pop, recurrence_cnt, 0)
                is_hazard = pri >= PRIORITY_EMERGENCY

                ts = now_ts()
                new_rec = {
                    "citizen_ticket_id": ctid,
                    "official_ticket_id": otid,
                    "citizen_id": sess["citizen_id"],
                    "village_id": vid,
                    "dept_id": did,
                    "is_hazard": is_hazard,
                    "severity": severity,
                    "affected_population": affected_pop,
                    "recurrence_count": recurrence_cnt,
                    "priority": pri,
                    "days_pending": 0,
                    "assigned_official_id": aoid,
                    "status": status,
                    "submitted_at": ts,
                    "resolved_at": "",
                    "rating": 0,
                    "description": desc,
                    "remarks": remarks,
                    "feedback": "",
                }
                grievances.append(new_rec)
                _recompute_active_case_priority(grievances, otid)
                _write_grievances_unlocked(grievances, nxt_ct, nxt_off)
                _prepend_history_unlocked(
                    ctid,
                    "Attached to Active Case" if linked_mode else "Submitted",
                    sess["name"],
                    ts,
                )
                view = _build_citizen_ticket_view(new_rec, grievances)
                _append_master_record_unlocked(
                    "GRIEVANCE_CONSOLIDATE" if linked_mode else "GRIEVANCE_SUBMIT",
                    ctid,
                    sess["name"],
                    (
                        f"CT-{ctid} -> OFF-{otid} | Petitioners: {view['petitioner_count']} | "
                        f"Village: {VILLAGES[vid]}; Dept: {DEPARTMENTS[did]}; "
                        f"Priority: {new_rec['priority']}% ({'Hazard >=75%' if new_rec['is_hazard'] else 'Standard <75%'}); Desc: {desc}"
                    ),
                    ts,
                )

            self._send_json(201, {"ok": True, "linked_existing": linked_mode, "ticket": view})
            return

        if path == "/api/citizen/reopen":
            sess = self._require_active_citizen()
            if not sess:
                return
            tid = parse_ticket_number(data.get("ticket_id"))
            if tid <= 0:
                self._send_json(400, {"error": "Invalid Citizen Ticket ID."})
                return
            with IO_LOCK:
                grievances, nxt_ct, nxt_off = _read_grievances_unlocked()
                g = next((row for row in grievances if row["citizen_ticket_id"] == tid), None)
                if not g:
                    self._send_json(404, {"error": f"Citizen Ticket CT-{tid} not found."})
                    return
                if g["citizen_id"] != sess["citizen_id"]:
                    self._send_json(403, {"error": "Forbidden: you can only reopen your own tickets."})
                    return
                if g["status"] != "Resolved":
                    self._send_json(400, {"error": f"Citizen Ticket CT-{tid} is currently '{g['status']}', not Resolved."})
                    return

                active_same = next(
                    (
                        row for row in grievances
                        if row["citizen_ticket_id"] != tid
                        and row["village_id"] == g["village_id"]
                        and row["dept_id"] == g["dept_id"]
                        and row["status"] != "Resolved"
                    ),
                    None,
                )
                if active_same:
                    g["official_ticket_id"] = active_same["official_ticket_id"]
                    g["status"] = active_same["status"]
                    g["remarks"] = active_same["remarks"]
                else:
                    g["status"] = "Pending"

                g["days_pending"] = 0
                g["recurrence_count"] = int(g.get("recurrence_count") or 1) + 1
                is_prev_haz = int(g.get("priority") or 0) >= PRIORITY_EMERGENCY or bool(g.get("is_hazard"))
                sev_r = _normalize_severity(g.get("severity"), is_prev_haz)
                pop_r = int(g.get("affected_population") or (950 if is_prev_haz else 150))
                g["severity"] = sev_r
                g["affected_population"] = pop_r
                g["priority"] = _compute_priority_score(sev_r, pop_r, g["recurrence_count"], 0)
                g["is_hazard"] = g["priority"] >= PRIORITY_EMERGENCY
                g["resolved_at"] = ""
                g["rating"] = 0
                g["feedback"] = ""
                _recompute_active_case_priority(grievances, g["official_ticket_id"])
                _write_grievances_unlocked(grievances, nxt_ct, nxt_off)
                ts_reopen = now_ts()
                _prepend_history_unlocked(tid, "Reopened by Citizen", sess["name"], ts_reopen)
                _append_master_record_unlocked(
                    "GRIEVANCE_REOPEN",
                    tid,
                    sess["name"],
                    f"CT-{tid} (OFF-{g['official_ticket_id']}) Status: {g['status']}; Priority: {g['priority']}",
                    ts_reopen,
                )
                view = _build_citizen_ticket_view(g, grievances)

            self._send_json(200, {"ok": True, "ticket": view})
            return

        if path == "/api/citizen/feedback":
            sess = self._require_active_citizen()
            if not sess:
                return
            tid = parse_ticket_number(data.get("ticket_id"))
            try:
                rating = int(data.get("rating"))
            except (TypeError, ValueError):
                rating = 0
            comment = sanitize_text(data.get("feedback"), 200)
            if tid <= 0 or not (1 <= rating <= 5):
                self._send_json(400, {"error": "Valid Citizen Ticket ID and 1–5 star rating required."})
                return
            with IO_LOCK:
                grievances, nxt_ct, nxt_off = _read_grievances_unlocked()
                g = next((row for row in grievances if row["citizen_ticket_id"] == tid), None)
                if not g:
                    self._send_json(404, {"error": f"Citizen Ticket CT-{tid} not found."})
                    return
                if g["citizen_id"] != sess["citizen_id"]:
                    self._send_json(403, {"error": "Forbidden: you can only rate your own tickets."})
                    return
                if g["status"] != "Resolved":
                    self._send_json(400, {"error": "Feedback can only be submitted after resolution."})
                    return
                if g["rating"] > 0:
                    self._send_json(409, {"error": f"CT-{tid} has already been rated ({g['rating']}/5)."})
                    return
                g["rating"] = rating
                g["feedback"] = comment
                _write_grievances_unlocked(grievances, nxt_ct, nxt_off)
                ts_fb = now_ts()
                _prepend_history_unlocked(tid, "Feedback Submitted", sess["name"], ts_fb)
                _append_master_record_unlocked(
                    "FEEDBACK_SUBMIT",
                    tid,
                    sess["name"],
                    f"CT-{tid} | Rating: {rating}/5; Comment: {comment or 'None'}",
                    ts_fb,
                )
                view = _build_citizen_ticket_view(g, grievances)

            self._send_json(200, {"ok": True, "ticket": view})
            return

        if path == "/api/official/update":
            sess = self._require_role("official")
            if not sess:
                return
            otid = parse_ticket_number(data.get("official_ticket_id"))
            new_status = sanitize_text(data.get("status"), 30)
            remarks = sanitize_text(data.get("remarks"), 200)
            if otid <= 0 or new_status not in ("Pending", "In Progress", "Escalated", "Resolved"):
                self._send_json(400, {"error": "Invalid Official Case ID or target status."})
                return

            with IO_LOCK:
                grievances, nxt_ct, nxt_off = _read_grievances_unlocked()
                group = [g for g in grievances if g["official_ticket_id"] == otid]
                if not group:
                    cit_match = next((g for g in grievances if g["citizen_ticket_id"] == otid), None)
                    if cit_match:
                        otid = cit_match["official_ticket_id"]
                        group = [g for g in grievances if g["official_ticket_id"] == otid]
                if not group:
                    self._send_json(404, {"error": f"Official Case OFF-{otid} not found."})
                    return
                dept_id = group[0]["dept_id"]
                if sess["dept_assigned"] != -1 and dept_id != sess["dept_assigned"]:
                    self._send_json(403, {"error": "Forbidden: Official Case belongs to another department."})
                    return
                active_members = [g for g in group if g["status"] != "Resolved"]
                if not active_members:
                    self._send_json(400, {"error": f"Official Case OFF-{otid} is already resolved."})
                    return

                ts = now_ts()
                for g in active_members:
                    g["status"] = new_status
                    g["assigned_official_id"] = sess["official_id"]
                    if new_status == "Escalated":
                        g["severity"] = 100
                    if remarks:
                        g["remarks"] = remarks
                    if new_status == "Resolved":
                        g["days_pending"] = 0
                        g["resolved_at"] = ts
                        g["is_hazard"] = int(g.get("priority") or 0) >= PRIORITY_EMERGENCY
                _recompute_active_case_priority(grievances, otid)
                updated_pri = int(active_members[0].get("priority") or 0)
                updated_haz = updated_pri >= PRIORITY_EMERGENCY

                _write_grievances_unlocked(grievances, nxt_ct, nxt_off)
                _prepend_history_unlocked(otid, new_status, sess["name"], ts)
                rtype_map = {
                    "Resolved": "GRIEVANCE_RESOLVE",
                    "Escalated": "GRIEVANCE_ESCALATE",
                }
                _append_master_record_unlocked(
                    rtype_map.get(new_status, "STATUS_UPDATE"),
                    otid,
                    sess["name"],
                    f"OFF-{otid} ({len(active_members)} synced) Status: {new_status}; Priority: {updated_pri}%; Remarks: {remarks or 'None'}",
                    ts,
                )

            self._send_json(200, {
                "ok": True,
                "official_ticket_id": otid,
                "status": new_status,
                "priority": updated_pri,
                "is_hazard": updated_haz,
                "synced_citizen_tickets": len(active_members),
            })
            return

        self._send_not_found()


class ThreadingHTTPServerV6(ThreadingHTTPServer):
    address_family = socket.AF_INET6


def run_server(host: str = HOST, port: int = PORT):
    servers = [ThreadingHTTPServer((host, port), PublicPortalHandler)]
    if socket.has_ipv6 and host in ("127.0.0.1", "localhost"):
        try:
            srv6 = ThreadingHTTPServerV6(("::1", port), PublicPortalHandler)
            t6 = threading.Thread(target=srv6.serve_forever, daemon=True)
            t6.start()
            servers.append(srv6)
        except OSError:
            pass
    print(f"Public Rural Service Portal running strictly for Citizens & Officials at http://localhost:{port}/")
    try:
        servers[0].serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down public portal cleanly.")
    finally:
        for srv in servers:
            srv.server_close()


if __name__ == "__main__":
    run_server()

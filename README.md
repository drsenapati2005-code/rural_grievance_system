# 🌾 Rural Public Service Request & Grievance Management System

> **Developed at DS Lab, Department of Computer Science & Engineering (CSE), PMEC Berhampur**  
> **Team Members:** Abhash Mohanty, Basudev Muni, Dibyaaranjan Senapati, Mannish Sahu  
> **Mentors:** Dr. Niranjan Panigrahi, Mrs. Rashmi Rani Panda

> **Multi-Mode Offline & Hardened Web Civic Governance Platform** — Native C11 Console Application (`rural_grievance.c` / `rural_app.exe`), Local Office & Admin Web Portal (`portal_server.py`, `admin_index.html`, `styles.css`, `app.js`), and Hardened Public Web Portal strictly for Citizens & Officials (`public_portal.py`, `public_index.html`, `public_styles.css`, `public_app.js`), unified around **Dual Ticket IDs (`CT-*` & `OFF-*`)**, a **Weighted `0–100%` Priority Formula**, and shared pipe-delimited `.txt` persistence.

---

## 📋 Table of Contents

- [Overview](#-overview)
- [Key Features & Role Workflows](#-key-features--role-workflows)
- [Dual Ticket IDs & Weighted 0–100% Priority Formula](#-dual-ticket-ids--weighted-0100-priority-formula)
- [System Architecture & Data Structures](#-system-architecture--data-structures)
- [Security Hardening](#-security-hardening)
- [Plain-Text Storage Schema](#-plain-text-storage-schema)
- [Project Structure](#-project-structure)
- [Build & Quick Start](#-build--quick-start)
- [Verification & Deliverables](#-verification--deliverables)

---

## 🌟 Overview

Gram Panchayat offices and rural Common Service Centres (CSCs) manage drinking-water, electricity, road, sanitation, and welfare complaints across surrounding villages under limited or intermittent connectivity. Traditional paper registers cause duplicate slips for the same fault, unprioritized public-safety hazards, and weak role separation on public terminals.

This system solves that end-to-end with **zero external databases and zero third-party frameworks**:

- **Interactive C11 Console Engine ([rural_grievance.c](rural_grievance.c), `4,076` lines):** Memory-managed C11 terminal application (`rural_app.exe`) featuring a Singly Linked List master ledger, Binary Search Tree (`O(log n)` lookup), descending Priority Queue triage, priority-sorted Unresolved Escalated list (`print_unresolved_escalated_list`), LIFO Audit Stack, mouse/keyboard **slide-out left sidebar**, terminal animations, one-time hardware-locked `Ctrl + Shift + A` Admin access, and 19-column pipe-delimited `.txt` persistence.
- **Local Office & Admin Web Portal ([admin_index.html](admin_index.html), [styles.css](styles.css), [app.js](app.js), [portal_server.py](portal_server.py)):** Serves a clean public-facing *Overview*, *Citizen*, and *Field Officer* UI at `http://127.0.0.1:8765/admin_index.html` (complete with priority-sorted Unresolved Escalated Problem tables), while keeping the **Grievance Register**, **Escalated Queue**, **Master Append-Only Ledger (`panchayat_records.txt`)**, **SLA Engine**, and **Roster Management** concealed inside the Admin Control Center (`Ctrl + Shift + A`, `?sys-admin`, or `#sys-admin`).
- **Hardened Public Web Portal — Citizens & Officials Only ([public_portal.py](public_portal.py), [public_index.html](public_index.html), [public_styles.css](public_styles.css), [public_app.js](public_app.js)):** Standalone standard-library Python server (`http://localhost:8080/`) matching the exact public UI layout (including priority-sorted Unresolved Escalated lists and Citizen Profile `Activate`/`Deactivate` self-controls) while enforcing **Zero Admin Surface** (`404` on `/admin*`, `/*.txt`, and `admin_device.key`), `HttpOnly; SameSite=Strict` 15-minute idle sessions, RBAC scoping, 3-attempt login lockouts, XSS/pipe sanitization, strict CSP (`default-src 'self'`), backend append logging to `panchayat_records.txt`, and an **autonomous in-memory offline/`file://` fallback** so `public_index.html` also works when opened directly without a running server.
- **Service Scope & Preloaded Baseline Dataset:** Covers `Block HQ` + `5` villages (`Rampur`, `Sitapur`, `Gopalpur`, `Krishnapur`, `Balipur`) and `5` departments (`Water Supply`, `Electricity`, `Roads`, `Sanitation`, `Welfare Schemes`), preloaded with **`50` Citizens**, **`25` Field Officials**, **`66` Grievances** (`10` Pending, `8` In Progress, `8` Escalated across `6` active cases `OFF-501, 508, 529, 514, 528, 511`, `40` Resolved — including resolved multi-citizen showcase `OFF-517` linking `CT-1017` and `CT-1066`), **`66` History Entries**, and **`137` Master Ledger Records**.

---

## 👥 Key Features & Role Workflows

### 1. Terminal UI & Slide-Out Navigation (`rural_grievance.c`)
- **Cross-Platform VT Terminal & Mouse Support:** Enables UTF-8 (`CP 65001`), ANSI box borders, and mouse tracking (Windows Console VT/mouse flags without Quick Edit stalls; SGR `\033[?1003h\033[?1006h` + `termios` on POSIX), cleanly pausing raw navigation during form prompts.
- **Collapsible Sidebar (`run_sidebar_menu`):** Defaults to a compact `▸MENU▸` edge strip, smoothly expands on left-edge hover or `Tab` / `M`, and routes directly to Citizen Portal (`1`), Official Portal (`2`), Exit (`0`), or the hidden hardware-verified `Ctrl + Shift + A` (`0x01`) Admin check.

### 2. Citizen Portal
- **Register & Login:** Register using Name, Aadhaar Number (duplicate Aadhaar blocked), and Phone Number. Soft-deactivated citizens (`active == 0`) cannot log in.
- **Submit Grievance with Smart Validation:** Select Village, Department, Description, **Severity** (`Low=25`, `Medium=50`, `High=75`, `Critical=100`), **Affected Population**, and **Recurrence Count**, with live 0–100% score calculation and Hazard (`>= 75%`) badge preview.
- **BST Receipt Tracking, Escalated Watchlist, Reopen & Rating:** Track personal receipts (`CT-*`) in `O(log n)` time (`bst_search`), inspect personal Unresolved Escalated Grievances sorted by Priority %, reopen resolved complaints (`days_pending = 0`, `recurrence_count++`, re-queued into PQ), and submit independent `1–5` star ratings and comments.

### 3. Official (Field Technician) Portal
- **Department-Scoped Triage & Unresolved Escalated List:** Orders consolidated active cases (`OFF-*`) by **Priority Score DESC → Petitioner Count DESC → Days Pending DESC**, alongside a dedicated **Unresolved Escalated Problems** panel displaying all priority/SLA parameters (`Case/Tickets`, `Village`, `Priority%`, `Hazard >=75%`, `Severity`, `Affected Pop.`, `Recurrence`, `Co-Rpts`, `Days`, `Status`, `Remarks`).
- **Co-Petitioner Inspection & Synced Resolution:** Clicking any `OFF-*` work order (or Unresolved Escalated row) displays all linked `CT-*` receipts (citizen names, phone numbers, descriptions). Status updates (`Pending`, `In Progress`, `Escalated`), field remarks, and `Resolved` closures automatically synchronize across every linked citizen receipt, prune the finished `OFF-*` node from `pq_front`, and **immediately remove solved cases from all Unresolved Escalated lists**.

### 4. Concealed Administrative Control Center (Local CLI & `admin_index.html` Only)
- **Full Grievance Register, Escalated Queue & `.txt` Hub:** Searchable/filterable ledger table, full priority-sorted Unresolved Escalated Queue (`#adm-escalated-tbody`), live status cards and content previews for `citizens.txt`, `officials.txt`, `grievances.txt`, `history.txt`, `panchayat_records.txt`, and `admin_device.key` binding status (`Link Local .txt Folder` / `Import .txt Files` supported).
- **Roster, Citizen & Dual-Tier SLA Controls:** Add/deactivate officers, assign departments, edit/deactivate/delete citizen profiles, run `+1 Day` SLA aging (auto-escalating **Hazardous grievances `priority >= 75%` at `days_pending >= 3`** via `HAZARD_ESCALATION_THRESHOLD = 3`, and **Standard grievances `< 75%` at `days_pending >= 7`** via `ESCALATION_THRESHOLD = 7`, promoting them to `Critical` Severity `100` with recomputed percentage score), inspect live DS structures, and view analytics.

---

## 🎯 Dual Ticket IDs & Weighted 0–100% Priority Formula

### Two-Tier Deduplication & Consolidation
1. **Tier-1 Same-Citizen Duplicate Guard (`ll_check_citizen_duplicate`):** If the same citizen already has an unresolved (`status != "Resolved"`) ticket for the exact `(village_id, dept_id)`, the duplicate is rejected and their existing `CT-*` and `OFF-*` IDs are shown.
2. **Tier-2 Co-Petitioner Consolidation (`ll_find_active_official_case`):** If a *different* citizen reports an active `(village_id, dept_id)` issue, a new unique `CT-*` receipt is issued and linked directly to the existing `OFF-*` work order—incrementing the petitioner count without duplicating rows in the Official Priority Queue.
   - *Seeded Showcase Examples:* Active cases `OFF-501` (`3` citizens, `87%` Hazard), `OFF-502` (`3` citizens, `40%` Standard), `OFF-503` (`2` citizens, `78%` Hazard), and Resolved showcase **`OFF-517`** (`Sitapur` + `Roads`, co-reported by Citizens `#2 Sunita Devi` [`CT-1017`, `5★`] and `#30 Poonam Shukla` [`CT-1066`, `4★`]).

### Weighted 0–100% Priority Score (`compute_priority_score`), 75% Hazard Rule & SLA Thresholds
Urgency is scored deterministically from `0` to `100%` across C CLI, Local Web Portal, and Public Web Portal:

$$\text{Priority Score} = 0.40 \times \text{Severity} + 0.30 \times \text{Impact} + 0.15 \times \text{Recurrence} + 0.15 \times \text{Waiting}$$

- **Severity (`40%`):** `Low = 25`, `Medium = 50`, `High = 75`, `Critical = 100`
- **Impact (`30%`):** `min(100, affected_population / 10)` (`1,000` affected people reaches `100`)
- **Recurrence (`15%`):** `min(100, recurrence_count * 25)` (`4` recurrences reaches `100`; cohort recalculation uses `max(recurrence_count, active_petitioner_count)`)
- **Waiting (`15%`):** `min(100, elapsed_days * 5)` (`20` waiting days reaches `100`)
- **Uniform 75% Hazard Threshold (`priority >= 75`):** Any problem whose Priority Score reaches **`75%` or above** is uniformly classified as a **Hazard** (`is_hazard = 1`), accelerating its automatic SLA escalation deadline from `7` days down to **`3` days** (`HAZARD_ESCALATION_THRESHOLD = 3` vs `ESCALATION_THRESHOLD = 7`).
- **UI Priority Badges & Unresolved Escalated Watchlist:** `75–100%` Hazard/Critical (red), `50–74%` Elevated (amber), `0–49%` Standard (blue). Unresolved escalated problems appear in dedicated priority-sorted tables near the grievance lists across both portals and automatically disappear once `status == "Resolved"`.

---

## 🏗 System Architecture & Data Structures

```text
  [ Citizen / Official / Locked Admin (Ctrl+Shift+A) ]
          │                   │
          ▼                   ▼
  rural_app.exe        portal_server.py (:8765)      public_portal.py (:8080)
  (C11 Console)        (Local UI + Admin + Raw .txt) (Citizens & Officials ONLY)
          │                   │                             │
          └───────────────────┴──────────────┬──────────────┘
                                             ▼
                     Synchronized Shared Folder Storage (Under Locks)
       citizens.txt · officials.txt · grievances.txt (19 cols) · history.txt · panchayat_records.txt
```

| Data Structure | C Symbol | Ownership / Invariant | Average Complexity |
| :--- | :--- | :--- | :--- |
| **Static Arrays** | `villages[6]`, `departments[5]`, `citizens[200]`, `officials[50]` | Fixed-capacity directories & `O(1)` name lookups | `O(1)` index; `O(n)` auth scan |
| **Singly Linked List** | `GrievanceNode *ledger_head` | Canonical owner of all Dual-ID records; Tier-1/Tier-2 checks & group sync | `O(n)` append / scan |
| **Binary Search Tree** | `BSTNode *bst_root` | Non-owning `*ref` index keyed by personal `citizen_ticket_id` (`CT-*`) | `O(log n)` search & insert |
| **Priority Queue** | `PQNode *pq_front` | One consolidated node per active `OFF-*` sorted by Score% DESC, Petitioners DESC, Days DESC | `O(1)` top peek; `O(k)` sorted sync |
| **LIFO Stack** | `HistEntry *hist_head` | Chronological status/audit history stack (newest entry first) | `O(1)` push; `O(h)` display |
| **Plain-Text Files** | 5 `.txt` files + `.key` | Human-readable `|`-delimited storage + append-only event ledger | `O(n)` load/save; `O(1)` append |

---

## 🔐 Security Hardening

- **Hardware-Locked C Admin Access:** Runs `get_machine_fingerprint()` (DJB2 hash of Windows `MachineGuid` or POSIX `machine-id`) compared against `admin_device.key` written once via `.\rural_app.exe --bind-admin`. Unbound machines reject `Ctrl + Shift + A` (`0x01`) with `[!] Invalid choice.`.
- **Zero Admin Attack Surface on Public Portal (`public_portal.py`):** Excludes all admin HTML/JS/routes, returns `404 Not Found` for `/admin*`, `/sys-admin`, `/api/admin*`, raw `*.txt`, `admin_device.key`, and server files; enforces `HttpOnly; SameSite=Strict` cookies (15-min idle expiry), RBAC route scoping, `5`-min lockout after `3` failed logins, and `Content-Security-Policy: default-src 'self'`.
- **DJB2 Admin Hash & Input Sanitization:** Admin verification hashes via 32-bit DJB2 (`1848599382UL`) in C and JS; official verification supports DJB2/constant-time checks (`hmac.compare_digest`). All inputs replace `|` with `/`, strip `\r`/`\n` (and `<`/`>` on the public web API), mask passwords, and clear sensitive C buffers via `memset()`.

---

## 💾 Plain-Text Storage Schema

| File | Format / Columns | Baseline Count |
| :--- | :--- | :--- |
| **`citizens.txt`** | `# NEXT_CITIZEN_ID` · `citizen_id\|aadhaar\|phone\|active\|name` | `50` records (`NEXT: 51`) |
| **`officials.txt`** | `# NEXT_OFFICIAL_ID` · `official_id\|username\|password\|dept_assigned\|active\|name` | `25` records (`NEXT: 126`) |
| **`grievances.txt`** | `# NEXT_CITIZEN_TICKET_ID`, `# NEXT_OFFICIAL_CASE_ID` · 19 columns: `citizen_ticket_id\|official_ticket_id\|citizen_id\|village_id\|dept_id\|is_hazard\|priority\|days_pending\|assigned_official_id\|status\|submitted_at\|resolved_at\|rating\|description\|remarks\|feedback\|severity\|affected_population\|recurrence_count` *(backward-compatible with 16-column rows)* | `66` records (`NEXT_CT: 1067`, `NEXT_OFF: 561`) |
| **`history.txt`** | `ticket_id\|action\|actor\|timestamp` (newest first) | `66` entries |
| **`panchayat_records.txt`** | Append-only master log: `TIMESTAMP \| SOURCE \| RECORD_TYPE \| #ID \| ACTOR \| DETAILS` (`CLI`, `WEB`, and `PUBLIC`) | `137` baseline rows |
| **`admin_device.key`** | Hex hardware fingerprint generated once by `.\rural_app.exe --bind-admin` | Optional (local admin PC) |

---

## 📁 Project Structure

```text
rural_grievance_system/
├── rural_grievance.c                   # C11 engine, Dual-IDs, >=75% hazard, 3d/7d SLA, escalated list (4,076 lines)
├── rural_app.exe                       # Compiled Windows C11 executable
├── portal_server.py                    # Local HTTP bridge (127.0.0.1:8765), raw .txt routes & master append (525 lines)
├── admin_index.html                    # Local Web UI markup (Overview, Citizen, Officer, concealed Admin) (698 lines)
├── styles.css                          # Warm Gram Panchayat stylesheet (547 lines)
├── app.js                              # Local portal logic, 0-100% scoring, >=75% hazard & escalated lists (2,770 lines)
├── public_portal.py                    # Hardened Citizens & Officials web server (localhost:8080, zero admin) (1,508 lines)
├── public_index.html                   # CSP-safe Public UI (zero admin DOM/inline handlers) (419 lines)
├── public_styles.css                   # Public UI stylesheet matching admin_index.html (478 lines)
├── public_app.js                       # Session-cookie API client, escalated lists & offline fallback (976 lines)
├── citizens.txt                        # Shared Citizen directory (50 rows)
├── officials.txt                       # Shared Official accounts (25 rows)
├── grievances.txt                      # Shared 19-col Dual-ID & Priority ledger (66 rows)
├── history.txt                         # Shared audit stack log (66 rows)
├── panchayat_records.txt               # Append-only chronological master ledger (137 baseline rows)
├── Rural_Grievance_Capstone_Report.pdf # 13-page PMEC Capstone Project Report (PDF)
├── Rural_Grievance_Data_Structure_Mapping.pdf # 6-page C Data Structure Mapping (PDF)
└── README.md                           # Project documentation
```

---

## 🚀 Build & Quick Start

### Option A — Native C11 Console Application
```powershell
# 1. Compile cleanly (GCC 16.2.0 / MinGW-w64)
gcc rural_grievance.c -o rural_app.exe -Wall -Wextra -Werror -std=c11

# 2. Optional one-time hardware binding on Admin machine
.\rural_app.exe --bind-admin

# 3. Run Console Portal (press Ctrl + Shift + A on Main Menu for bound Admin access)
.\rural_app.exe
```

### Option B — Local Office & Admin Web Portal (`127.0.0.1:8765`)
Run `python portal_server.py` and visit `http://127.0.0.1:8765/admin_index.html`. Press **`Ctrl + Shift + A`** (or visit `?sys-admin` / `#sys-admin`) for the Admin Control Center.

### Option C — Hardened Public Web Portal (`localhost:8080`)
Run `python public_portal.py` and visit `http://localhost:8080/` for strict Citizen & Official web access with zero Admin endpoints.

---

## ✅ Verification & Deliverables

- **C11 Build & Binary Verification:** Compiled `rural_grievance.c` with `-Wall -Wextra -Werror -std=c11` (`0` errors/warnings); verified `66`-record seeding (uniform `is_hazard == (priority >= 75)`, `OFF-501..511` unresolved escalated baseline, `OFF-517` resolved showcase), Tier-1 duplicate guard, Tier-2 co-petitioner linking (`OFF-502` weighted `75%` hazard promotion), hardware-locked `--bind-admin` / `Ctrl+Shift+A` SLA escalation (**3-day Hazard SLA** vs **7-day Standard SLA**), priority-sorted `print_unresolved_escalated_list()` exclusion on Resolve, and `|` → `/` sanitization.
- **Public & Bridge Web Verification:** Verified `py_compile` on `portal_server.py` & `public_portal.py`, JS balance checks (`mode=None, stack=[]`) across `app.js` & `public_app.js`, HTTP `404` on `/admin*` & raw `.txt`/`.key` in `public_portal.py`, `/api/meta` and `/api/official/cases` `escalated_cases` sorting & resolved-case exclusion, RBAC & 3-attempt `429` lockouts, `PUBLIC` master log appends into `panchayat_records.txt`, and C CLI cross-reload parity.
- **Documentation & Report Deliverables:** [Rural_Grievance_Capstone_Report.pdf](Rural_Grievance_Capstone_Report.pdf) & [Rural_Grievance_Data_Structure_Mapping.pdf](Rural_Grievance_Data_Structure_Mapping.pdf).

# Software Requirements Specification

## Lisan al-Dawat Tools — Document Converter Suite, Lisanly Spell Checker, and Admin Dashboard

**Document version:** 1.0
**Status:** Draft, reflecting the system as implemented as of this document's writing
**Repository:** `shabbirmaanak/LSD-OCR` (mirrored as `shabbirmaanak/tools.iqrapedia`)
**Production host:** `tools.iqrapedia.in`

---

## 1. Introduction

### 1.1 Purpose

This document specifies the functional and non-functional requirements of **Lisan al-Dawat Tools**, a free, public, offline-first suite of document and text tools for the Dawoodi Bohra community, and of its private **Admin Dashboard**. It is written for:

- the project's maintainer and any future contributor, as a reference for what each tool must do and why;
- anyone reviewing the system's data-handling and privacy posture;
- whoever picks up a backlog item, so the as-built behavior and known gaps are recorded in one place rather than only in commit history.

### 1.2 Scope

The system is a Python/FastAPI backend plus a set of static, server-rendered HTML/CSS/JS pages, deployed as a single Vercel project, with a small number of Node.js serverless functions for the Lisanly sub-product. It covers:

- **Seven public tools**: Document & OCR Converter, Double-Tap Letter Fix, Awraq Booklet Converter, PDF & Office Converter, Insert Page Numbers (Pagination), Phonetic Typing, and Lisanly Spell Checker (web page, browser extension, and Android keyboard).
- **One private tool**: the Admin Dashboard, used only by the maintainer to review community input and the health of the system.
- **One planned, not-yet-built tool**: LisanFlow (speech-to-text), scoped but out of this document's "as built" sections except where noted.

Explicitly out of scope for this document: the retired/experimental "Thing B" statistical transliteration model, and any Arabic↔Lisan al-Dawat full-translation feature — both are backlog items, not shipped functionality.

### 1.3 Definitions, Acronyms, Abbreviations

| Term | Meaning |
|---|---|
| **LSD / Lisan al-Dawat** | The script/language variant this entire project serves; also used loosely for "the community's own written form." |
| **Legacy font** | An older, non-Unicode-compliant Lisan al-Dawat keyboard font (e.g. Al-Kanz, Kanzmarjan, Amiri Urdu variants) where a given glyph's code point does not match standard Unicode Arabic — text typed in one looks correct on a machine with the matching font installed, and wrong everywhere else. |
| **Double-tap** | A legacy typing convention where a letter without its own key was produced by pressing an existing key twice (e.g. `سس` standing in for `ں`). |
| **Preset** | A named source→target correction rule set, keyed in the database and code (e.g. `alkanz_normal`, `doubletap`, `phonetic_forward`). One table, `approved_rules`, serves every preset. |
| **Community rule / suggestion** | A correction a site visitor proposes via "Suggest a fix"; reviewed by the admin before (or, for uploads, immediately upon) becoming an approved rule. |
| **Trust level** | `base` (seeded at launch), `reviewed` (admin-approved or admin-uploaded), `community` (auto-inserted from repeated anonymous agreement) — used to rank which answer Phonetic Typing shows first when a word has more than one candidate. |
| **Awraq** | A saddle-stitch printed booklet; the Awraq tool turns a sermon/text PDF into print-ready booklet signatures. |
| **Relay / relay service** | An external, separately hosted (Render) microservice that performs generic file-format conversion (e.g. PDF→PPTX) that this project does not implement itself. |
| **Turso** | The SQLite-compatible, HTTP-accessed database service this project uses for all of its persistent data (two separate databases: the main one, and Lisanly's own). |

### 1.4 References

- `backend/app.py` — FastAPI application and all HTTP endpoints.
- `backend/db.py` — main database schema and access functions.
- `backend/lisanly_db.py` — Lisanly database access functions.
- `db/lisanly_schema.sql` — Lisanly's database schema (authoritative).
- `backend/converter_engine.py`, `backend/phonetic_engine.py`, `backend/legacy_font_decoder.py`, `backend/doc_parser.py` — core conversion logic.
- `vercel.json` — routing table for pages, Python functions, and the Lisanly Node.js functions.
- `frontend/*.html` — one file per public tool, plus `admin.html`.

### 1.5 Overview

Section 2 describes the system as a whole. Section 3 specifies each tool's and the admin dashboard's functional requirements. Section 4 covers external interfaces (pages, API endpoints). Section 5 covers data requirements. Section 6 covers non-functional requirements. Section 7 is a glossary/known-limitations appendix.

---

## 2. Overall Description

### 2.1 Product Perspective

This is a standalone web product, not a component of a larger system. All tools are reachable from the public homepage (`/`) with no login. The admin dashboard (`/admin`) is a separate, token-gated page not linked from the public site. The system intentionally has **no AI/ML component in its live request path** for any shipped tool — every live conversion is rule-based (regex/dictionary substitution) or a deterministic file-format conversion; this is a project-level design principle, not an incidental limitation (see §6.2).

### 2.2 Product Functions (summary)

| # | Function | Tool |
|---|---|---|
| 1 | Fix legacy-font-encoded or typed-PDF/Word text and export a clean, correctly-encoded `.docx` | Document & OCR Converter |
| 2 | Fix double-tap letter artifacts in typed text | Double-Tap Letter Fix |
| 3 | Split a sermon/text PDF into print-ready RTL saddle-stitch booklets | Awraq Booklet Converter |
| 4 | Convert between PDF, Word, Excel and PowerPoint, with legacy-LSD-font awareness for PDF sources | PDF & Office Converter |
| 5 | Add page numbers (Western, Eastern Arabic-Indic, or Persian/Urdu digits) to a document | Insert Page Numbers |
| 6 | Transliterate English-phonetic input to Lisan al-Dawat script and back, live, with ambiguous-word picking | Phonetic Typing |
| 7 | Spell-check Lisan al-Dawat text (web overlay, browser extension, Android keyboard) | Lisanly |
| 8 | Let any visitor submit a correction, a handwriting sample, or general feedback | shared across tools |
| 9 | Let the maintainer review suggestions/handwriting/feedback, monitor system health, and bulk-upload corrections directly into any tool's data | Admin Dashboard |

### 2.3 User Classes and Characteristics

- **Public visitor** — a Dawoodi Bohra community member (a "khidmat guzar," per the homepage's own framing) who needs to fix or produce a document. No account, no login, may be on a low-bandwidth mobile connection. Not assumed to be technical.
- **Admin (the maintainer)** — the single user of the Admin Dashboard, authenticated by a hashed password and a short-lived session token, operating from a small, explicitly-registered set of admin devices.
- **Community contributor** — a public visitor who uses "Suggest a fix," submits a handwriting sample, or leaves feedback; anonymous, identified only by a salted, non-reversible hash and coarse geography (country/region — see §6.2), never by IP address.

### 2.4 Operating Environment

- **Hosting:** Vercel (serverless Python functions for the main app; separate Node.js serverless functions for Lisanly's own endpoints).
- **Database:** Turso (libSQL over HTTP), two independent databases — the main one (every tool except Lisanly's own dictionary tables) and Lisanly's own.
- **File storage:** Vercel Blob, used transiently for large-file chunked uploads (deleted immediately after use — see §6.2).
- **External dependency:** a separately hosted Render microservice ("the relay") for generic Office/PDF format conversion that isn't legacy-LSD-font-aware.
- **Client:** any modern desktop or mobile browser; no installed software required for the web tools. The Lisanly browser extension and Android keyboard are separate, optional installable clients.

### 2.5 Design and Implementation Constraints

- **No AI in the live path.** Every conversion a user actually receives is deterministic (rule tables, dictionary lookups, or straightforward file-format transcoding). This is a stated community-trust requirement, not a cost-saving default.
- **No raw IP address is ever stored or displayed anywhere in the system.** Usage and suggestion tracking use a salted one-way hash plus coarse (country/region) geolocation only.
- **Data stays in project-controlled storage.** No third-party AI service, analytics SDK, or ad network is embedded in any public page.
- **Single admin.** The admin dashboard is designed for one operator, not a multi-admin workflow with roles; "admin devices" registration (see §3.9) is the closest thing to access control beyond the password.

### 2.6 Assumptions and Dependencies

- Users supply the original PDF/Word file where possible; scanned/photographed documents are explicitly declined by the Document & OCR Converter and PDF & Office Converter's legacy-font path (see §3.1, §7) because OCR accuracy on this script is not yet good enough to present as a finished result (tracked separately, see §7).
- The Render relay service being reachable is a dependency for non-PDF Office conversions and for any Office conversion that doesn't go through the LSD-aware pre-flight path.
- Lisanly's Node.js functions and the main Python backend are deployed together but run as architecturally separate runtimes with separate databases; they communicate only over HTTP (see §4.2, §4.3).

---

## 3. System Features (Functional Requirements)

Each feature below is given a short ID prefix for traceability (e.g. `FR-CONV-#` for the Converter). "Shall" denotes a mandatory requirement; "should" denotes a design intent that is already met but is not safety- or correctness-critical.

### 3.1 Document & OCR Converter (`/converter`)

**Purpose:** the flagship tool — take a document whose Lisan al-Dawat text was typed in an old, non-Unicode legacy font (or is otherwise typed digitally, not scanned), and return clean, Unicode-correct text and a downloadable `.docx`.

| ID | Requirement |
|---|---|
| FR-CONV-1 | The system shall accept a `.pdf` or `.docx`/text upload, or pasted text, and a chosen correction preset (`alkanz_normal`, `alkanz_urdu`, `kanzmarjan`, `amiri_urdu`). |
| FR-CONV-2 | For a PDF, the system shall extract text directly (not via OCR) and, where the source uses a recognized legacy font, shall decode its glyphs to standard Unicode before applying preset correction rules. |
| FR-CONV-3 | The system shall apply the chosen preset's correction rules, merged with any admin-approved community rules for that preset, to the extracted text. |
| FR-CONV-4 | The system shall reject image uploads (PNG/JPG/WEBP/BMP/TIFF) and PDFs that appear to be scans or photos, with a clear, specific message directing the user to supply the original file instead — this is a deliberate accuracy safeguard, not an oversight (see §7). |
| FR-CONV-5 | The system shall preserve per-line layout information from the source PDF where available, and use it to improve the structure of the exported Word document rather than only emitting flat paragraphs. |
| FR-CONV-6 | The system shall flag spans of text it decoded with low confidence, and the frontend shall visibly mark these for the user rather than presenting a silently-guessed result as certain. |
| FR-CONV-7 | The system shall export the corrected text as a native `.docx` with right-to-left paragraph direction and the Kanz-al-Lulu font embedded, so the file displays correctly even without that font installed locally. |
| FR-CONV-8 | The frontend shall overlay Lisanly spell-check highlighting on the converter's preview, letting a user catch likely misspellings in the same pass as the font-encoding fix. |
| FR-CONV-9 | The system shall let a user submit a "Suggest a fix" correction directly from a highlighted span, without leaving the converter page. |
| FR-CONV-10 | For files too large for a normal multipart upload, the system shall support a chunked upload path via Vercel Blob, and shall delete the temporary blob immediately after the conversion reads it. |

### 3.2 Double-Tap Letter Fix (`/doubletap`)

**Purpose:** fix text typed on a legacy keyboard layout that had no dedicated key for certain letters (گ، ٹ، چ، ں، ے، پ), where the convention was to press an existing letter's key twice.

| ID | Requirement |
|---|---|
| FR-DT-1 | The system shall accept pasted text or an uploaded document and apply the `doubletap` preset's rules, which map each double-letter sequence to its correct single Unicode character. |
| FR-DT-2 | The system shares its conversion and export endpoints with the Document & OCR Converter (`/api/convert`, `/api/export-docx`); the system shall attribute usage and error logs for this shared path correctly between the two tools by preset value and, where the path is itself shared (e.g. generic export), by the page's own `Referer`. |
| FR-DT-3 | The system shall apply any admin-approved community rules for the `doubletap` preset in addition to its built-in rule table. |

### 3.3 Awraq Booklet Converter (`/awraq`)

**Purpose:** take a longer sermon/text PDF and produce print-ready, right-to-left saddle-stitch booklet signatures.

| ID | Requirement |
|---|---|
| FR-AWR-1 | The system shall accept a PDF upload and re-paginate it into saddle-stitch (booklet) page order, respecting right-to-left binding. |
| FR-AWR-2 | The system shall return a downloadable, print-ready PDF of the resulting booklet signature(s). |
| FR-AWR-3 | The system shall clean up any server-side temporary files or blobs created during the conversion (`/api/awraq/cleanup`) rather than retaining them past the request. |

### 3.4 PDF & Office Converter (`/office`)

**Purpose:** general-purpose conversion between PDF, Word, Excel and PowerPoint, with a special legacy-LSD-font-aware path for PDF sources so community documents don't come out mangled the way they would through a generic converter.

| ID | Requirement |
|---|---|
| FR-OFF-1 | The system shall list, per source file extension, which target formats are supported (`/api/office/formats`). |
| FR-OFF-2 | For a PDF source, the system shall first check whether the PDF is typeset in a known legacy LSD font; if so, it shall decode and rule-correct the text itself (producing Markdown/HTML as an intermediate) before any format conversion, rather than handing raw, still-encoded glyphs to the generic relay. |
| FR-OFF-3 | For sources that are not legacy-LSD-font PDFs, or for target formats the LSD-aware path doesn't yet produce, the system shall send the file to the external conversion relay and return its result. |
| FR-OFF-4 | The system shall require no AI-based document understanding anywhere in this path; all conversion is deterministic format transcoding. |
| FR-OFF-5 *(partial — see §7)* | The legacy-LSD-font-aware path's output quality for Excel and PowerPoint targets is a known gap relative to its Word output; this is tracked as backlog, not asserted as complete here. |

### 3.5 Insert Page Numbers (`/pagination`)

**Purpose:** add page numbers to a document that doesn't have them, in a choice of numeral systems.

| ID | Requirement |
|---|---|
| FR-PAG-1 | The system shall accept a `.docx`, PDF, or image upload without existing page numbers. |
| FR-PAG-2 | The system shall let the user choose the numeral system: Western (1, 2, 3…), Eastern Arabic-Indic (١، ٢، ٣…), or Persian/Urdu digits. |
| FR-PAG-3 | The system shall return a paginated copy of the input in its original format. |
| FR-PAG-4 | For large files, the system shall support the same chunked-upload-via-blob path as the Converter (`/api/add-page-numbers/from-blob`). |

### 3.6 Phonetic Typing (`/phonetic`)

**Purpose:** let a user type English phonetically and see it transliterated live into Lisan al-Dawat script, or the reverse direction.

| ID | Requirement |
|---|---|
| FR-PHON-1 | The system shall transliterate input live, in either direction (`phonetic_forward`: English→LSD; `phonetic_reverse`: LSD→English), via `/api/phonetic/convert`. |
| FR-PHON-2 | The lookup shall use the same `approved_rules` table as the Converter/Double-Tap presets, keyed by its own preset values, so one correction/upload mechanism (see §3.9.6) serves both features. |
| FR-PHON-3 | When a source word has more than one admin-trusted candidate target at the same trust tier, the system shall present all of them to the user as a pick-list rather than silently choosing one — this is intentional support for genuinely ambiguous spellings, not a defect. |
| FR-PHON-4 | The system shall prefer a `reviewed`/`base`-trust candidate over a `community`-trust one when both exist for the same source word, and shall fall back to showing every `community`-trust candidate only when no higher-trust candidate exists. |

### 3.7 Lisanly Spell Checker (`/lisanly`, browser extension, Android keyboard)

**Purpose:** check Lisan al-Dawat spelling against a maintained dictionary, with corrections offered in one click; also embeds into other browsers/keyboards as a standalone product.

| ID | Requirement |
|---|---|
| FR-LIS-1 | The system shall let a user paste text and see misspelled words underlined, each with a suggested correction. |
| FR-LIS-2 | Lisanly's check/suggest/quote endpoints shall run as independent Node.js serverless functions against Lisanly's own, separate Turso database — not the main site's database. |
| FR-LIS-3 | The system shall let a user submit a suggested dictionary correction from the checker UI. |
| FR-LIS-4 | The Lisanly browser extension and Android keyboard shall offer the same spell-checking capability embedded in the user's own typing surface, outside the browser tab. |
| FR-LIS-5 | Any error Lisanly's Node.js functions encounter shall be forwarded to the main backend's error log (`/api/internal/log-error`) so it is visible in the Admin Dashboard's Tool Health panel alongside every other tool's errors, despite running in a separate runtime. |

### 3.8 LisanFlow (planned — not yet implemented)

**Purpose:** speech-to-text for Lisan al-Dawat. Scoped (see project backlog) but **not built**; listed here only so this document's tool inventory is complete and so a future implementer starts from the already-agreed scope rather than re-deriving it. No functional requirements are asserted for it in this version of the document.

### 3.9 Admin Dashboard (`/admin`)

**Purpose:** a single private page, not linked from the public site, where the maintainer reviews community input, watches for problems across every tool, and can push corrections live without a code deploy.

#### 3.9.1 Authentication

| ID | Requirement |
|---|---|
| FR-ADM-1 | The system shall require a password login (`/api/admin/login`) that returns a session token; every other admin endpoint shall require that token (`X-Admin-Token` header) and shall reject requests without it. |
| FR-ADM-2 | The system shall store only a salted hash of the admin password, never the password itself. |
| FR-ADM-3 | The system shall support registering specific "admin devices" so that usage logged from the admin's own browsing is distinguishable from public-visitor usage in the stats (`/api/admin/admin-devices`). |

#### 3.9.2 Text Suggestions review

| ID | Requirement |
|---|---|
| FR-ADM-4 | The system shall list pending community-submitted corrections (`/api/admin/suggestions`) with their original/corrected text, context, and target preset. |
| FR-ADM-5 | The system shall let the admin approve or reject a suggestion (`/api/admin/suggestions/{id}/review`); approval shall insert it into `approved_rules` at `reviewed` trust level and invalidate the relevant caches so it takes effect without a deploy. |

#### 3.9.3 Handwriting Samples review

| ID | Requirement |
|---|---|
| FR-ADM-6 | The system shall list submitted handwriting samples and let the admin view each image (`/api/admin/handwriting-samples`, `.../{id}/image`). |
| FR-ADM-7 | The system shall let the admin mark a sample reviewed/rejected (`/api/admin/handwriting-samples/{id}/review`). |

#### 3.9.4 Feedback review

| ID | Requirement |
|---|---|
| FR-ADM-8 | The system shall list general feedback submissions (`/api/admin/feedback`) and let the admin change a submission's status (`/api/admin/feedback/{id}/status`). |

#### 3.9.5 Usage Stats

| ID | Requirement |
|---|---|
| FR-ADM-9 | The system shall summarize usage per tool (request counts, bytes/lines processed) over time (`/api/admin/usage-summary`). |
| FR-ADM-10 | The system shall show coarse usage geography (country/region only — see §6.2) without ever exposing a visitor's IP address (`/api/admin/usage-geo`). |
| FR-ADM-11 | The system shall exclude or separately flag usage generated from a registered admin device so the maintainer's own testing doesn't distort community-usage figures. |

#### 3.9.6 Tool Health

| ID | Requirement |
|---|---|
| FR-ADM-12 | The system shall log every server error (HTTP 5xx and unhandled exceptions) across all Python endpoints automatically, attributing each to the tool it occurred in by request path (and, where the path is shared between two tools, by `Referer`), without requiring per-endpoint instrumentation. |
| FR-ADM-13 | The system shall accept forwarded errors from Lisanly's separate Node.js runtime (`/api/internal/log-error`) so Lisanly's failures appear in the same panel as every other tool's. |
| FR-ADM-14 | The system shall show live up/down status and latency for each external dependency the tools rely on: the main Turso database, Lisanly's Turso database, and Vercel Blob storage (`/api/admin/system-health`). |
| FR-ADM-15 | The system shall let the admin mark an individual error, or every open error (optionally filtered by tool), as resolved; "resolved" shall mean dismissed/acknowledged only — it shall not attempt any automated fix. |
| FR-ADM-16 | The dashboard's overview strip shall show a live count of open (unresolved) problems as one of its at-a-glance KPIs. |

#### 3.9.7 Upload Content

**Purpose:** let the admin push bulk corrections directly into a tool's live data — no code deploy, no waiting for individual community suggestions — while still catching the case where an upload would silently overwrite something already there.

| ID | Requirement |
|---|---|
| FR-ADM-17 | The system shall let the admin choose an upload target: any Converter/Double-Tap correction preset, either Phonetic Typing direction, Lisanly's dictionary spelling corrections (`house_style`), or Lisanly's vocabulary list (`words`) (`/api/admin/upload/targets`). |
| FR-ADM-18 | The system shall accept a simple text file (one correction per line, `wrong<TAB>right` or `wrong,right`) for any rule-table or dictionary-correction target, and a word list (optionally `word<TAB>frequency`) for the vocabulary target. |
| FR-ADM-19 | An uploaded entry that has no existing, conflicting counterpart shall be added and take effect immediately, without further admin action. |
| FR-ADM-20 | An uploaded entry whose key already exists in the database with a **different** value shall not be silently applied; the system shall instead present it to the admin as a conflict — showing the existing value and the incoming value side by side — with explicit actions: **Replace** (use the new value), **Keep both** (rule/Phonetic targets only — insert the new value as a second, equally legitimate candidate, consistent with Phonetic's existing support for genuinely ambiguous words), or **Skip** (do nothing). |
| FR-ADM-21 | The vocabulary (`words`) upload target shall never produce a conflict: an already-known word is left untouched, since there is no single "correct" frequency to adjudicate. |
| FR-ADM-22 | Every entry an admin upload adds, by any path, shall be recorded at `reviewed` trust level — the same level a manually-approved suggestion receives — since an admin's direct upload is, by definition, already trusted. |

---

## 4. External Interface Requirements

### 4.1 User Interfaces

One static HTML page per tool (`frontend/*.html`), sharing a common visual design system (the "Stitch" redesign) and a common header/navigation pattern, each independently reachable at its own path. The homepage (`/`) links to every public tool; the admin dashboard (`/admin`) is deliberately not linked from any public page, and both its `<title>` and a `noindex, nofollow` meta tag keep it out of search engines.

| Path | Page |
|---|---|
| `/` | Homepage / tool index |
| `/converter` | Document & OCR Converter |
| `/doubletap` | Double-Tap Letter Fix |
| `/awraq` | Awraq Booklet Converter |
| `/office` | PDF & Office Converter |
| `/pagination` | Insert Page Numbers |
| `/phonetic` | Phonetic Typing |
| `/lisanly` | Lisanly Spell Checker |
| `/admin` | Admin Dashboard (private) |

### 4.2 API / Software Interfaces

All endpoints below are served by the main FastAPI backend (`backend/app.py`) unless marked **[Node]** for Lisanly's separate Vercel Node.js functions.

**Public / shared:**

| Endpoint | Purpose |
|---|---|
| `GET /api/presets` | List available correction presets |
| `POST /api/convert` | Core text/document conversion (Converter, Double-Tap) |
| `POST /api/export-docx`, `POST /api/export-docx-layout` | Export corrected text as `.docx` |
| `GET /api/rules/community` | Fetch merged admin-approved community rules for a preset |
| `POST /api/suggestions` | Submit a community correction suggestion |
| `POST /api/phonetic/convert` | Phonetic Typing conversion |
| `POST /api/add-page-numbers`, `POST /api/add-page-numbers/from-blob` | Pagination |
| `GET /api/fonts`, `POST /api/upload-font`, `GET /api/sample` | Converter supporting endpoints |
| `GET /api/awraq/cleanup`, `POST /api/awraq/convert` | Awraq |
| `GET /api/office/formats`, `POST /api/office/convert-lsd`, `POST /api/office/convert` | PDF & Office Converter |
| `POST /api/handwriting-samples` | Submit a handwriting sample |
| `POST /api/feedback` | Submit general feedback |
| `POST /api/lisanly/check` **[Node]** | Lisanly spell-check |
| (Lisanly suggest/quote endpoints) **[Node]** | Lisanly suggestion submission, quote-of-the-day |
| `POST /api/internal/log-usage`, `POST /api/internal/log-error` | Internal — cross-runtime usage/error forwarding (fixed tool allowlist; not for external use) |

**Admin (all require `X-Admin-Token`):**

| Endpoint | Purpose |
|---|---|
| `POST /api/admin/login` | Authenticate |
| `GET/POST /api/admin/admin-devices` | Manage registered admin devices |
| `GET /api/admin/suggestions`, `POST /api/admin/suggestions/{id}/review` | Suggestions review |
| `GET /api/admin/handwriting-samples`, `GET .../{id}/image`, `POST .../{id}/review` | Handwriting review |
| `GET /api/admin/feedback`, `POST /api/admin/feedback/{id}/status` | Feedback review |
| `GET /api/admin/usage-summary`, `GET /api/admin/usage-geo` | Usage stats |
| `GET /api/admin/blob-health`, `GET /api/admin/system-health` | Dependency health |
| `GET /api/admin/errors`, `POST /api/admin/errors/{id}/resolve`, `POST /api/admin/errors/resolve-all` | Tool Health / error log |
| `GET /api/admin/upload/targets` | List upload targets |
| `POST /api/admin/upload/rules`, `POST /api/admin/upload/rules/resolve-conflict` | Converter/Phonetic rule upload |
| `POST /api/admin/upload/lisanly-house-style`, `.../resolve-conflict` | Lisanly dictionary upload |
| `POST /api/admin/upload/lisanly-words` | Lisanly vocabulary upload |

### 4.3 Communication Interfaces

- **Main backend ↔ main Turso database:** HTTP(S), libSQL wire protocol, synchronous (blocking) calls from within `async def` request handlers — a known architectural characteristic (see §6.1), not a defect.
- **Main backend ↔ Lisanly Turso database:** same protocol, via `backend/lisanly_db.py`, entirely independent connection/configuration from the main database.
- **Lisanly Node.js functions ↔ Lisanly Turso database:** same database as above, accessed independently by the Node.js runtime (not through the Python backend).
- **Lisanly Node.js functions → main backend:** a single internal, fixed-allowlist HTTP call (`/api/internal/log-error`, `/api/internal/log-usage`) for cross-runtime observability only — never for data access.
- **Main backend ↔ Render relay:** HTTPS, for generic Office/PDF format conversion (§3.4).
- **Main backend ↔ Vercel Blob:** used only transiently for chunked large-file uploads; blobs are deleted immediately after being read.

---

## 5. Data Requirements

### 5.1 Main database (Turso)

| Table | Purpose |
|---|---|
| `suggestions` | Community-submitted corrections awaiting or past review |
| `approved_rules` | The single source→target rule table serving Converter, Double-Tap, and Phonetic Typing (both directions), keyed by `preset` and `trust_level` |
| `handwriting_samples` | Submitted handwriting images and their review status |
| `usage_events` | Per-request usage logging (tool, bytes/units, salted user hash, coarse geography, admin-device flag) |
| `admin_devices` | Registered devices whose usage is distinguished from public usage |
| `feedback_submissions` | General feedback and its status |
| `blob_cleanup_log` | Record of transient Vercel Blob objects created and cleaned up |
| `error_log` | Tool Health panel's error records (tool, path, message, resolved state) |

### 5.2 Lisanly database (separate Turso instance)

| Table | Purpose |
|---|---|
| `words` | Vocabulary list (word, frequency) — additive only, no conflict concept |
| `house_style` | Preferred/current spelling per word (old_form → new_form) — single-column primary key, full conflict-review semantics on upload |
| `english`, `arabic` | Transliteration/near-spelling reference tables (multi-row-per-key by design; **out of scope** for the admin upload pipeline, see §3.9.7) |
| `rozat`, `hadith`, `nasihat`, `qasaid` | Quote/poetry source material used elsewhere in Lisanly; not correction data, **out of scope** for the upload pipeline |

### 5.3 Data retention and privacy rules

- No table anywhere in the system stores a raw IP address.
- `usage_events` and suggestion/feedback submissions identify a visitor only by a salted, one-way hash plus coarse (country/region) geography.
- Vercel Blob objects used for chunked uploads are deleted as soon as the request that needed them completes, success or failure.

---

## 6. Non-Functional Requirements

### 6.1 Performance

- Each dependency ping on the Tool Health panel (§3.9.6) is a single lightweight `SELECT 1` or equivalent; **observed** local round-trip latency during development testing was on the order of 300–900 ms per call to Turso over HTTP. This is a backend-synchronous-call characteristic (the Turso client is a blocking `requests` call executed inside `async def` handlers), which means several dependency/data calls issued in quick succession queue rather than run concurrently on a single worker. This is accepted, pre-existing behavior; converting the database client to an async library would be a larger refactor and is not currently planned (tracked in the backlog, not in this document's requirements).
- No specific page-load or conversion-latency SLA is defined; the practical target is "comfortable on a modest mobile connection," consistent with the product's stated audience.

### 6.2 Security and Privacy

- **No AI in the live request path** for any shipped tool (§2.5) — this is treated as a trust requirement on par with a security requirement for this community.
- **No raw IP address stored or displayed**, anywhere, under any admin view (§5.3).
- Admin access is gated by a hashed password and a session token; all admin endpoints require the token and reject requests without it.
- The admin dashboard is not linked from the public site and is marked `noindex, nofollow`.
- The one cross-runtime internal endpoint (`/api/internal/log-error`, `/api/internal/log-usage`) accepts only a fixed, server-side allowlist of tool names — it is not a general-purpose write API.

### 6.3 Reliability / Availability

- A failure in one tool's request path must not take down another tool: the global exception handlers log and return a clean error response rather than crashing the process.
- A failure to reach an external dependency (Lisanly's database, Vercel Blob, the Render relay) must be visible on the Tool Health panel, not only in server logs the admin would have to go looking for.
- An admin content upload that cannot resolve a conflict automatically must never silently overwrite existing, different data — it must always be surfaced for an explicit admin decision (FR-ADM-20).

### 6.4 Usability / Accessibility

- Every public tool must state in its own page what it does and does not support (e.g. the Converter's explicit, specific rejection message for scans/photos — FR-CONV-4) rather than failing silently or with a generic error.
- The admin dashboard's error/conflict cards must show the existing value and the incoming value side by side, in plain language, so a non-developer admin can make the right call without reading logs.

### 6.5 Maintainability

- One shared rule table (`approved_rules`) and one shared upload-with-conflict-review mechanism serve three logically distinct features (Converter corrections, Double-Tap corrections, Phonetic Typing both directions) — a new correction preset requires adding it to a lookup dict, not new endpoints or new UI.
- Admin-facing upload targets are declared server-side (`UPLOAD_RULE_PRESETS` in `backend/app.py`) and fetched by the frontend at runtime, so adding a new preset does not require a matching frontend change.

---

## 7. Appendix

### 7.1 Known Limitations / Explicitly Out-of-Scope Behavior (as of this document)

These are deliberate current-state facts, each already tracked as a separate backlog item — listed here so this SRS doesn't imply a capability the system does not yet have:

- **Scanned/photographed documents are not processed by the Converter or the PDF & Office Converter's legacy-font path.** OCR accuracy on this script is a known, separately tracked problem; the system rejects these inputs with a specific message rather than returning a low-quality result (FR-CONV-4).
- **The Office Converter's legacy-LSD-font-aware path is most mature for Word output**; Excel and PowerPoint outputs for legacy-font PDF sources are a tracked gap (FR-OFF-5).
- **LisanFlow (speech-to-text)** is scoped but not implemented (§3.8).
- **Full Arabic↔Lisan al-Dawat translation** is a scoped-only backlog item, not a shipped feature.
- A non-deterministic glyph shape-match tie-break (ں vs ن) in the legacy-font decoder is under active investigation.
- Several large printed books remain to be transcribed into the OCR training corpus; this affects future OCR quality, not any tool's current behavior.

### 7.2 Glossary

See §1.3.

### 7.3 Document Maintenance

This document should be revised whenever a tool's actual behavior changes in a way that would make a requirement above false — in particular, when any item in §7.1 is resolved, its corresponding requirement in §3 should be updated from "partial"/"known gap" to a plain requirement, and the item removed from §7.1.

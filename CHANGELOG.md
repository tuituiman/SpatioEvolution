# Changelog

All notable changes to **SpatioEvolution** are documented in this file.

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) — versioning follows [Semantic Versioning](https://semver.org/).

---

## [2.1.0] — 2026-12-15

### ✨ Added
- **2D Kernel Density Estimation (KDE) Heatmap** — Replaced fixed-circle heatmaps with Mercator-aligned 2D KDE (`Quartic Biweight` / `Gaussian`), Silverman's automatic bandwidth + `0.5–50 km` manual slider, `Global Max` (default) vs `Per-frame` scaling, weighted (`cases/km²`) vs unweighted (`pts/km²`) density, optional boundary clipping, opacity slider, and continuous KDE legends across Explorer, Compare Modal, and Export Studio
- **Coordinate Point Customization & 10 km Buffer** — Added `By Value` vs `Single Color` strategy across `Points` / `Scaled` modes, heatmap `Overlay Points` color/visibility controls, and expanded boundary radius buffer presets up to `10,000 m`
- **Multi-Area & Multi-Map Export Studio** — Added multiple independent map widgets with `shared-canvas` / `per-map` color scales, multi-level non-overlapping map callouts, line-chart default for multi-area Epi Curve comparison, and transparent background GIF / WebM streaming export

### 🐛 Fixed
- **Thailand DDC 7-Day Epi Week** — Aligned `weekly_epi` week numbering (including `_tryWeekStr` week-string imports) with Thailand Department of Disease Control's week numbers (`Week 1` = Sunday of Jan 1 week) while keeping full 7-day Sunday–Saturday windows
- **Comprehensive System Bug Audit** — Fixed 34 verified issues spanning KDE grid undersampling & cumulative deduplication, `L.imageOverlay` z-order, transparent GIF RGB565 quantization buffer slicing, coordinate/KDE persistence & dataset switching guards, comparison/export legend synchronization, `Infinity` & `calcBreaks` edge cases, and restored map callouts default rendering (`263` passing unit/regression tests)

---

## [2.0.0] — 2026-06-27

### ✨ Added
- **Canvas Export** — Export map as PNG image or MP4 video with drag-and-drop widget layout (map, chart, title, legend, logo)
- **Timeline Animation** — Animate choropleth/bubble maps over time with play/pause/step controls
- **Map Label Callouts** — Display top-N or threshold-based labels on map features; labels filtered dynamically by current timeline frame
- **Bubble Map** — Proportional circle visualization on top of choropleth base
- **Heatmap Mode** — Kernel density estimation visualization for coordinate data
- **Coordinate Points Mode** — Plot raw GPS coordinates on map
- **Spatial Statistics** — Moran's I global/local spatial autocorrelation, DBSCAN clustering, SaTScan-like hotspot detection
- **Comparison Mode** — Side-by-side map comparison with synchronized timeline
- **EpiCurve** — Time-series bar chart synchronized with map timeline
- **Health Zone Scope** — Filter data by National, Regional, and Provincial health zones (12 เขตสุขภาพ)
- **PWA Support** — Installable as mobile/desktop app via `manifest.json`
- **Data Persistence** — IndexedDB-backed dataset storage with configurable retention days
- **Thai Encoding Repair** — Automatic Mojibake fix for legacy Excel/CSV files
- **Multi-sheet Excel** — Select specific sheet when importing `.xlsx` files
- **Bilingual UI** — Thai / English interface toggle

### 🔒 Security
- Content Security Policy (CSP) via `<meta>` tag
- `X-Content-Type-Options: nosniff` header
- `Referrer-Policy: strict-origin-when-cross-origin` header
- `Permissions-Policy` disabling camera, microphone, geolocation, payment, USB
- `robots: noindex, nofollow` to prevent search engine indexing

### ⚙️ Infrastructure
- GitHub Actions CI/CD with two-job pipeline: `quality → build-and-deploy`
- Security audit (`npm audit --audit-level=high`) in CI
- ESLint + TypeScript type check in CI
- Unit test coverage report in CI
- Dependabot for automated dependency updates (npm weekly, GitHub Actions monthly)
- Manual chunk splitting: `react-vendor`, `leaflet-vendor`, `zustand-vendor`
- Web Workers for heavy computation: Excel ingestion, DBSCAN, Moran's I

### 🗺️ GeoData
- Province level: 77 จังหวัด
- District level: 928 อำเภอ
- Subdistrict level: 7,255 ตำบล (optional, ~12 MB)
- Thai name dictionary for location matching

---

## [1.0.0] — 2025 (Initial Release)

### Added
- Basic choropleth map visualization
- Excel/CSV data ingestion
- Province-level administrative boundaries

---

> **Note:** ข้อมูลทุกชุดประมวลผลในเครื่องของผู้ใช้เท่านั้น ไม่มีการส่งข้อมูลออกไปยัง server ใด ✅

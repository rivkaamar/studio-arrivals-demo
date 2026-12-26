# Studio Arrivals

[![CI](https://github.com/rivkaamar/studio-arrivals-demo/actions/workflows/ci.yml/badge.svg)](https://github.com/rivkaamar/studio-arrivals-demo/actions/workflows/ci.yml)

A full-stack operations and attendance management platform built for multi-location workshop studios tracking health-fund (HMO) commitments.

Instead of manually matching daily arrivals to valid commitments in spreadsheets, secretaries enter a date and a name in a keyboard-first, Google Sheets-style interface. The server automatically resolves the patient, selects the active commitment for that date, tracks visit counts (up to 10 visits per commitment), highlights row status (green for valid, yellow on the 10th visit, red when missing or invalid), and generates monthly workshop reports.

The app also includes a built-in **Model Context Protocol (MCP) server** (implemented directly over stateless HTTP JSON-RPC with no external SDK) so AI assistants can query and update sheets through the exact same domain rules and audit log.

## Features

- **Multi-studio configuration:** Per-studio rules (commitment validity duration, display columns, reporting accounts, ID formatting) live in a single declarative config (`server/src/studios.js`).
- **Role-based access:**
  - **Secretary:** Private shareable studio link (no password) to record, edit, and delete arrivals, export sheets, and view absence lists for their studio only.
  - **Manager:** Full access across all studios (Studio Alpha, Studio Beta, Studio Gamma) for patients, commitments, Excel/Google Sheets imports, history, workshop reporting, studio links, and bot keys.
  - **Owner:** Cross-studio reconciliation board comparing opened commitments against health-fund payment reports.
  - **AI Assistant (MCP):** Authenticated via Bearer bot key over `/mcp` with 15 domain-level tools and full audit logging.
- **Custom RTL spreadsheet UI:** Built from scratch in React + Vite with keyboard navigation, cell selection ranges, in-cell editing with autocomplete, column filters, copy/paste, and a custom date picker.
- **Pure-function business logic:** Arrival matching, visit counting, and workshop reporting rules are isolated in `server/src/logic.js` and thoroughly unit-tested.
- **Full audit trail:** Every write—whether from the web UI or the MCP endpoint—records actor, timestamp, before/after state, and target in SQLite.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React Spreadsheet UI<br/>(Vite, RTL, keyboard-first)"]
  end
  Bot["AI Assistant<br/>(Any MCP client)"]

  subgraph Server["Node 22+ · Express"]
    REST["REST API<br/>auth · sheet · report · owner"]
    MCP["MCP Endpoint /mcp<br/>JSON-RPC, 15 tools"]
    Sheet["sheet.js<br/>writes + audit log"]
    Logic["logic.js<br/>pure matching & reporting rules"]
    Rules["studios.js<br/>per-studio configuration"]
    Excel["excel.js<br/>XLSX/CSV imports & exports"]
  end

  DB[("SQLite<br/>node:sqlite")]

  UI -- "fetch + polling" --> REST
  Bot -- "Bearer bot key" --> MCP
  REST --> Sheet
  MCP --> Sheet
  Sheet --> Logic
  Logic --> Rules
  REST --> Excel
  Sheet --> DB
```

## Tech Stack

- **Frontend:** React 18, Vite, Vitest, React Testing Library
- **Backend:** Node.js 22+ (built-in `node:sqlite` & `node:test`), Express, Multer, SheetJS (`xlsx`)
- **Testing:** Unit & API integration tests (Node test runner + Vitest), Playwright E2E tests
- **Containerization:** Docker (multi-stage build)

## Local Development

Requires **Node.js 22+** (for the built-in `node:sqlite` module).

```bash
npm install
npm run dev        # Starts Express API + Vite dev server (http://localhost:5173) with sample data
```

In development mode, the login screen provides one-click demo buttons for each studio secretary (`alpha`, `beta`, `gamma`) and the `manager` role.

## Running Tests & Build

```bash
npm test           # Run server tests (node:test) and client tests (Vitest)
npm run build      # Build production frontend bundle
npm run test:e2e   # Run Playwright end-to-end tests
```

## Running with Docker

```bash
docker build -t studio-arrivals-demo .
docker run -p 3001:3001 studio-arrivals-demo
```

Then open `http://localhost:3001`.

## License

[MIT](LICENSE)

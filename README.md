# Servo MCP

Servo MCP is a Cloudflare Worker MCP App for running Servo WASM as an isolated,
headless browser. It exposes the browser engine through Streamable HTTP at
`/mcp` and provides a small MCP Apps UI for loading pages and viewing rendered
screenshots.

The project files in this repository are MIT licensed. `servo-wasm/` is a Git
submodule and keeps its own license and notices; the MIT license here does not
change the license of Servo or its other dependencies.

## MCP tools

The server exposes focused tools. The browser UI is a ChatGPT MCP App resource, and the same app is advertised with a global sidebar entrypoint; browser tools are linked to that shared UI. The search tool has a dedicated search view within the app. Every browser, HTTP, and search tool accepts a `sessions` array of per-tab
entries. Each entry carries its own operation arguments and optional `sessionId`.
Omit `sessionId` or set it to a falsy value (`null`, `false`, `0`, or `""`) to
create a new tab and perform the operation. The newer `actions` array and
`sessionID` field remain accepted as compatibility aliases. A truthy ID must identify an
existing session: active tabs are reused and sleeping tabs are restored
automatically. Unknown IDs return `SESSION_NOT_FOUND` with status 404 and an
MCP error response, without creating replacement tabs. Malformed truthy IDs are
rejected during input validation.

Every tool returns an ordered top-level `responses` array with one response
object per action. Each object includes `actionIndex`, its resolved `sessionID`,
and either the action response or its error. A top-level `metadata` object
reports aggregate response, success, and failure counts. Entries execute strictly in input-array order, including repeated targets for
the same session.
Status checks use the same action shape with empty action objects (`{}`). A new
session created by a status action returns its status; an existing session
reports runtime availability without forcing a page reload. HTTP tools now
create real Servo sessions by default and return their IDs.

- `servo_web_search`
- `servo_session_status`
- `servo_navigate`, `servo_reload`, `servo_history`
- `servo_inspect`, `servo_evaluate`, `servo_get_capabilities`
- `servo_http_request`, plus `servo_http_get`, `servo_http_post`, `servo_http_put`,
  `servo_http_patch`, `servo_http_delete`, `servo_http_head`, and `servo_http_options`
- `servo_click`, `servo_type_text`, `servo_press_key`, `servo_scroll`, `servo_wait`
- `servo_screenshot`, `servo_register_font`
- `servo_recording_start`, `servo_recording_stop`, `servo_recording_status`,
  `servo_recording_download`

The `servo_web_search` tool supports `auto`, `all`, `brave`, `google`, `bing`, `duckduckgo`, and `yandex` providers. It navigates actual Servo WASM browser sessions to search pages and parses their DOM markup. Searches accept a `sessions` array with one `query`, `provider`, and optional `sessionId` per entry. Each search action uses one tab and visits its providers sequentially. Search entries also execute sequentially in array order; the result maps each entry index to its resulting session ID. Repeating a sessionId deliberately runs multiple searches in the same tab, in order. New browser sessions can be more CPU- and memory-intensive than the old Worker-only request adapters. Search engines can change their markup, require JavaScript, or block automated browsing; results are best-effort.

For example, to run two searches in separate browsers, creating a new one
for the first action and reusing an existing browser for the second:

```json
{
  "actions": [
    {"sessionID": null, "query": "Servo WASM", "provider": "brave"},
    {"sessionID": "00000000-0000-4000-8000-000000000001", "query": "MCP sessions", "provider": "bing"}
  ]
}
```

Each sessionId is paired with that entry's arguments, not placed in a separate
positional array. The response preserves action order and reports
`actionIndex` and `sessionID` for each operation. `null`, `false`, `0`, `""`, or an omitted `sessionID` creates a fresh independent session for that action. The same truthy sessionID may be repeated in a batch to reuse one tab across multiple sequential operations.

The HTTP tools send requests through Servo-WASM's **Cloudflare MESH public-network transport**, not page `fetch()`. This avoids browser CORS and opaque-origin failures when calling JSON API hosts that do not serve HTML at their root. Each action may contain `sessionID`, `width`, and `height`; a new session is initialized with a harmless inline HTML document, while an existing session is reused. The HTTP request itself is executed by the Worker transport and does not inherit page cookies or credentials. Credential-bearing headers are rejected. Each result includes the session ID for reuse.

**Transport security:** the Worker validates every destination and redirect against its public-network policy, blocks HTTPS-to-HTTP redirects, rejects credential-bearing request headers, and bounds request bodies, response bodies, and execution time. The Cloudflare Mesh egress policy is implemented in Servo-WASM, not Servo MCP. Use only public HTTP(S) destinations. Mutating requests are never replayed automatically.


All HTTP tools share a generic request widget that opens with the original
request, response, and available screenshot already populated. Edit the URL,
method (including custom methods), JSON headers, and request body, then press
**Send request** to make another request through `servo_http_request`. Batches
show **Send N requests** and send the displayed actions together. Original
redirect, timeout, and response-size options are preserved. Opening the widget
never sends a request; host layout updates do not replay results or reload images.
The browser, HTTP, and search widgets report only intrinsic content height,
coalesce resize notifications, and stop observing size on teardown.

Each completed HTTP action also gets an 800 × 600 Servo screenshot of the returned content.
A temporary offline renderer uses the captured body, with scripts and external
resources blocked. Opening the widget does not repeat the request. Hosted PNGs
expire after 24 hours. If capture fails, the HTTP response is still available.

`servo_navigate` and `servo_inspect` also include this same citation-style
`results` entry for rendered pages, while retaining their existing `page`
summary for compatibility.

For example, open several pages with `servo_navigate`:

```json
{
  "sessions": [{ "url": "https://example.com" }, { "url": "https://example.org" }]
}
```

Then inspect those tabs with `servo_inspect`:

```json
{
  "sessions": [{ "sessionId": "<first returned ID>" }, { "sessionId": "<second returned ID>" }]
}
```

Existing and new tabs can be mixed in one call. Put a session ID directly on each action that targets an existing tab. A non-falsy sessionId may be repeated in one call; repeated operations run sequentially against that same tab. Keep each returned `sessionID` mapped to its tab; there is no
session-list, session-start, or session-close tool. Sessions expire after
30 days without use.

New tabs default to 1280 × 720. Optional `width` and `height` in an action
choose the initial viewport and are rejected with an existing ID. Navigation
accepts exactly one of `url` or `html` (up to 1 MiB of UTF-8), so inline test
pages can be loaded directly and restored later. Register a font with
`servo_register_font` and then navigate using its returned ID when needed.

Screen recording is an asynchronous start/stop/status/download flow. Start a
recording for a tab, continue browsing it, stop the recording, poll its status
while the Worker encodes H.264 MP4, then request the direct download link. The
recording captures video only, at up to 960×540 and 3 fps; the default is 2 fps
for up to 30 seconds, with a 60-second maximum. The Durable Object stays active
while capturing frames, so recording time adds duration charges. Completed files
and download links are retained for up to 24 hours, with up to three completed
recordings per tab. The direct download URL is a bearer link; do not share it.
The H.264 encoder is compiled from `h264-mp4-encoder` v1.0.12 with Emscripten's
ahead-of-time Embind bindings and dynamic code generation disabled, so it runs
under the Worker runtime's code-generation restrictions. Its generated module,
WASM, source revision, and applicable upstream licenses are in `src/vendor/`.

Each session is one tab routed to its own SQLite-backed Durable Object, which
serializes operations and stores a chunked restore snapshot. Each completed
browser-tool call checkpoints every `localStorage` and `sessionStorage` entry,
the complete cookie jar (including `HttpOnly` cookies), and each visited
origin's IndexedDB database schema and records. Storage keys and values are not
truncated, and the snapshot has no app-level byte ceiling. Browser storage
quotas, Durable Object storage capacity, and Worker runtime resources still
apply. Cache Storage remains runtime-local and incomplete in this Servo build.

The live Servo WASM runtime has no application-level idle hold. When a browser
tool call and its snapshot writes finish, the Durable Object is eligible for
Cloudflare-managed hibernation; a later call automatically restores the saved
tab state and reloads the current page. Cloudflare currently hibernates eligible
objects after about 10 seconds, but controls the exact timing. The checkpoint
preserves URL, viewport, scroll position, common form values, registered fonts,
and the source for inline HTML pages. It does not preserve the JavaScript heap,
browser history, arbitrary DOM mutations, or application state held only in
memory. Restoring never replays prior tool actions. Sessions are deleted after
30 days without use, which also deletes the snapshot and saved assets. Letting the Durable Object hibernate avoids billing
for an application timer that holds it awake; restoring Servo still uses Worker
CPU time. See [Cloudflare's Durable Object lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/).

`servo_evaluate` runs JavaScript in the page realm and awaits a returned
promise within the call's time budget. It can inspect Servo's DOM, CSS, canvas
and browser APIs. Results are WebDriver-style JSON clones.
Servo reports supported, partial, unsupported and unverified features through
`servo_get_capabilities`. This describes the Cloudflare WASM Worker port, not
every feature implemented by Servo's native builds; `unsupportedReasons`
explains known port-specific constraints.

The endpoint currently has no authentication. A `sessionID` is therefore a
bearer capability: anyone who obtains it can use that session. Do not
share it or use this testing endpoint for sensitive browsing.

The server limits a pump to 15 seconds, resumable inline HTML to 1 MiB, response bodies
to 8 MiB and each browser session to 50 subrequests. Only public HTTP(S) URLs
are allowed. The host also sets Cloudflare's `global_fetch_strictly_public` flag
so Worker fetches cannot connect to private network targets after DNS
resolution. Do not remove either layer when deploying.

## Local setup

The app downloads the deployable Servo Worker package from the latest successful
`main` run of the public `gptenv/servo-wasm` Actions workflow. For local use,
create a fine-grained GitHub PAT scoped only to `gptenv/servo-wasm` with
**Actions: Read**, then copy `.env.example` to `.env` and set
`SERVO_WASM_GITHUB_TOKEN`. The token stays in the ignored local `.env` file;
never commit `.env` or put this PAT in GitHub Actions secrets.

```sh
npm ci
npm run typecheck
npm test
npm run dev
```

Run `git submodule update --init` and stage the browser engine following the
[servo-wasm Worker instructions](servo-wasm/ports/servo-js-wasm/cloudflare-worker/README.md)
before starting both Workers with `npm run dev`.

The local health endpoint is `http://127.0.0.1:8788/health`; the MCP endpoint is
`http://127.0.0.1:8788/mcp`. Connect ChatGPT Developer Mode or MCP Inspector to
the HTTPS `/mcp` URL exposed by your development tunnel. The app uses current
Cloudflare `createMcpHandler` with stateless Streamable HTTP and the MCP Apps UI
resource convention. The browser widget completes the `ui/initialize` handshake
before it accepts tool input or calls tools. Viewport screenshots are stored on
the session and returned to the widget in tool-result `_meta` (a Worker URL
plus inline PNG bytes when the capture is at most 96 KiB). Each tab retains its eight
most recent screenshots for up to 24 hours. Closing the browser session revokes its screenshot URLs.
Larger captures are stored as 512 KiB chunks. The browser UI
resource allows that Worker origin in `ui.csp.resourceDomains` and
`openai/widgetCSP.resource_domains`, and the widget falls back from a `data:`
URL to the hosted PNG when a host CSP blocks one of them.

## Deployment

`servo-mcp` serves MCP, App widgets and download URLs. Its
`BROWSER_SESSIONS` binding targets the SQLite-backed Durable Objects on the
private `servo-wasm` Worker. That Worker owns browser session state,
navigation, in-page HTTP, search, and recording. Deploy the browser Worker
before deploying this Worker to a new environment. The production migration is
defined in the servo-wasm configuration and transfers the existing session
namespace with its contents.

CI runs the MCP typecheck and tests, then deploys the MCP Worker on `main`
using the repository's `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`
secrets. The token needs Workers Scripts:Edit and Account Settings:Read on
the target account. The browser Worker's deployment credentials additionally
need Connectivity Directory:Bind for the `MESH` binding.

- MCP endpoint: <https://servo-mcp.defcronyke.workers.dev/mcp>
- Health: <https://servo-mcp.defcronyke.workers.dev/health>

## License

MIT for Servo MCP code in this repository. The Servo WASM submodule and all
third-party packages remain under their own license terms.

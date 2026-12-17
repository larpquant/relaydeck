# Relaydeck 1.1.0

Capture API requests and webhooks locally, inspect sanitized payloads, and replay them against a local port or HTTPS staging service.

## Editable replays

- Edit headers, query parameters and request bodies without changing the original capture.
- Format JSON, validate drafts before sending, preserve repeated query keys and reset changes.
- Choose a target for a single replay. Inspect the response in history and jump back to the original capture.
- Supply test credentials for one send. Recognized secrets are masked before saving replay history.

## Getting started

Extract `relaydeck-1.1.0.zip`, open the extracted directory and run `npm start` with Node.js 24 or later. Open [localhost:8787](http://localhost:8787) and try **Edit & replay** on a sample with **Local echo** selected. No dependency installation is required.

The capture listener runs on port 8788. Only JSON and URL-encoded form bodies up to 1 MiB are supported for replay. Redaction is heuristic. Review the request and selected destination before sending.

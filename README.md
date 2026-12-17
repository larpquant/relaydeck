# Relaydeck

A local API and webhook inspector with one-click replay. Node.js 24 or newer runs the server, including SQLite. The browser uses bundled fonts and icons. No package installation, account, or network connection is needed for local use.

## Start

[Download the latest release](https://github.com/larpquant/relaydeck/releases/latest) and extract the ZIP, or clone the repository.

```sh
git clone https://github.com/larpquant/relaydeck.git
cd relaydeck
npm start
```

Run `npm start` in the project directory and open [the dashboard](http://localhost:8787). All three listeners bind to IPv4 loopback.

| Service | Default URL | Override |
| --- | --- | --- |
| Dashboard and controls | http://localhost:8787 | PORT |
| Capture on any path | http://localhost:8788 | CAPTURE_PORT |
| Local echo target | http://localhost:8789 | ECHO_PORT |

Select a sample and click **Replay** to see a real response from the local echo target. The first live capture hides the samples. Use **Settings** to bring them back.

## Capture a request

```sh
curl 'http://localhost:8788/webhooks/orders?source=shop&token=demo' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer example' \
  -d '{"order_id":1042,"amount":4900,"customer":{"password":"demo"}}'
```

Look for `POST /webhooks/orders` in **Traffic**. Three fields should be redacted. The listener acknowledges accepted requests with HTTP 200 and a generated ID. It does not automatically forward traffic. Pause **Listening** to return 503 without capturing new requests. Press `/` to search and use the up and down arrows to move between requests.

For an external webhook provider, use its local forwarding tool or a tunnel you control and forward only the capture port. Keep the dashboard and echo service private. The capture endpoint accepts requests without authentication. Set appropriate access and rate limits on any public tunnel.

## Replay

1. Choose **Local echo → Add target** in the footer. Name the target and enter a base URL such as `http://localhost:3000` or `https://staging.example.com/v2`. Saving selects it.
2. Check the target, method, path, query and body. Clicking **Replay** sends a real request, which can change data at the destination. The captured path and query are appended to the target's optional prefix.
3. Inspect **Response** and **Replay history** for status, headers, duration, body or transport errors. **Copy cURL** uses the selected target. Use **Edit & replay** to try a variation.

HTTP targets are limited to loopback. Other targets require HTTPS. Redirects are returned without following them. Replays have a 10-second deadline. The capture size limit and replay response limit are each 1 MiB.

## Edit a replay

Open **Edit & replay** (the pencil on small screens) on a capture or an earlier replay. The editor starts with a copy of the sanitized request. The method and path stay fixed.

- **Body** accepts JSON or URL-encoded form data. Set the corresponding `Content-Type` in **Headers**. Use **Format JSON** to check and indent a JSON payload.
- **Headers** lets you add, change or remove fields. Each name must be unique. Relaydeck manages transport details such as `Host` and `Content-Length`.
- **Query** accepts decoded names and values. Repeated names keep their order. Relaydeck escapes special characters when sending.

Choose a target in the editor and click **Replay draft**. This choice applies to this send only. **Reset draft** restores the starting fields, and **Cancel** discards the draft. The editor never updates the original capture. After sending, **Replay history** opens on the new result, marked **Edited**. Use **More actions → View original** while the source is still in Traffic.

New credentials entered in the editor are sent to the selected target. Use short-lived test credentials and check the destination before sending. Relaydeck masks detected values in the saved replay and checks responses for literal echoes. Transformed values and unrecognized secrets can still appear. Replaying from history uses the sanitized copy. Enter fresh credentials again if needed.

## Privacy and fidelity

- The server masks recognized credentials before writing to SQLite, including common API keys, cookies, authorization, password, signature and token fields. Use **Redaction** to add field names before sending traffic. Matching ignores capitalization and punctuation. New rules do not rewrite earlier records.
- Redaction is heuristic. Review paths, field names, values and headers before replaying or exporting. Use test data. Avoid secrets in target URLs and names, which are stored as entered.
- Masked headers are dropped from replays. Query, JSON and form values keep their `[REDACTED]` placeholders. Authentication and webhook signatures may therefore fail. JSON and URL-encoded data are reserialized, so original wire bytes can differ.
- Supported bodies are JSON and URL-encoded forms. JSON objects and arrays are also recognized when sent with common default content types. Binary, multipart, compressed, unstructured text and malformed JSON bodies are omitted. Requests with omitted bodies cannot be replayed.
- Data is stored locally in `.data/relay.sqlite` by default. Set `RELAY_DATA` to change the directory. Storage is plaintext and bounded to 250 captures and 100 replay records. Replay history includes its own sanitized copy of each request. Clear both lists to remove both copies.
- The capture response is Relaydeck's acknowledgement. The echo target reports the method, path and byte count. Use your own target to see your application's behavior.

## Tests

Run `npm test`. The suite uses temporary SQLite storage and ephemeral loopback servers to check capture, masking, target validation, edited and unedited replays, draft validation, restart persistence, and deletion. No external staging service is contacted.

Inter, JetBrains Mono and Lucide licenses are in [licenses](licenses/).

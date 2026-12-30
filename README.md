# Prism Studio

**Version 1 — shipped (1.1.0):** Image-only creative chat using the fal Agent SDK. Create, upload, edit, compare revisions, answer clarifications, cancel, recover saved results, search the gallery and download. One password-protected reviewer workspace.

**Version 2 — priorities:**
1. Per-user projects and deletion controls for privacy.
2. Cost estimates before sending to make spending predictable.
3. Provider reconciliation for uncertain submissions to safely unblock interrupted chats.
4. Video if the account supports it, to animate an approved still.

[Live studio](https://prism-studio-lakshit.fairybrass128.chatgpt.site/) · [3:14 demo](https://prism-studio-lakshit.fairybrass128.chatgpt.site/demo) · [One-page product write-up](WRITEUP.md)

Built for the GoStudio Product Engineering Intern assignment. The reviewer login is shared separately. The examples and video need no login and use no credits.

## Review without spending credits

1. Open the demo. Drag the divider over the ear pads or use the arrow keys. The prompt only requested a color change, but the model changed subtle details too.
2. Sign in and open **My images**. Search for a saved image or filter by **Edits**. Open an edit, then select **Compare**. The default is its source; you can choose any other saved image in that chat.
3. Click **Edit** on either result or **Reuse prompt** on a past message. These fill the composer without sending. An uploaded reference must be attached again when reusing its prompt.

For a live run, use **Product photography**, edit the prompt and send it once. A saved image or an uploaded JPEG, PNG or WebP (up to 4 MB) switches the composer to edit mode. Only send non-sensitive material. All reviewers share the same chat history; prompts and references go to fal.

## Run locally

Use Node.js 24 and npm. Run the tests without credentials. To sign in locally, copy the environment template and fill in the reviewer password. For generation, supply a fal key with the Agent preset and access to the approved models.

```sh
npm ci
npm test
npm run validate
cp .env.example .env
# Set STUDIO_PASSWORD and, for live generation, FAL_KEY in .env
npm run check:fal   # optional read-only check; requires a key
npm start
```

On PowerShell use `Copy-Item .env.example .env`. Open http://127.0.0.1:3000. With no key, the local app still supports sign-in and the example edit; new images are disabled.

| Environment variable | Purpose |
| --- | --- |
| FAL_KEY | Server-only fal credential. Never include it in frontend code. |
| STUDIO_USER | Reviewer login ID. |
| STUDIO_PASSWORD | Unique random password of at least 16 characters. |
| MAX_REQUESTS | Shared request ceiling, default 20. Set to 0 to prevent new jobs. |
| PORT, HOST | Local only. Defaults: 3000 and 127.0.0.1. |

The supplied key was issued until **2 January 2027**. If access is denied or locked, use **Check access** after the provider restores it. Saved images remain available after key expiry. New generations, edits and provider-side recovery require valid access. Never commit .env, local storage or credentials.

## From a prompt to a saved image

- `client/ui.js` manages the composer, drafts, history and polling. `client/compare.js` renders the keyboard-accessible comparison. User and agent text is rendered as text, not HTML.
- `worker/index.js` routes requests. Public routes serve the example and video. Private routes require a session. `worker/security.js` handles throttling, expiring cookies, bounded reads and upload validation.
- `worker/turns.js` validates input, reserves a request ID and checks the workspace ceiling in a conditional insert. The same ID is the SDK idempotency key. The browser can look up a lost acknowledgement via `GET /api/requests/{id}` instead of sending again.
- `worker/agent.js` uses `@fal-ai/client@1.11.0-alpha.4`. Creation options: FLUX Schnell, FLUX Dev, Nano Banana 2.1 and GPT Image 2. The last two also have edit routes. Creation uses a model override. Editing targets the corresponding edit endpoint in the instruction with a saved artifact ID or uploaded reference. The provider account is the final enforcement boundary.
- The server stores the response ID and retrieves that response on refresh. It checks sequence numbers to prevent stale results overwriting newer ones. Clarifications and approvals use the original input request ID. Cancellation targets the active response, not the whole conversation.
- `worker/images.js` checks the media host, format and size, then saves the image in private object storage. Downloads use a local image ID. `GET /api/gallery` lists images with their prompts and source links in one query.

## Failure behavior and tests

A completed response with an image wins over text saying “queued”. When a transfer fails, retry the download, not generation. If submission times out before fal returns an ID, the conversation stays uncertain and reserves a slot. The app cannot automatically reconcile that case. Starting a new request could incur a second charge.

The counter limits submissions, not total cost. A settled cost is shown only if the provider returns it in USD. An uploaded reference is sent to fal with a one-day storage lifecycle request. It is not saved as a separate gallery item.

`npm test` builds the worker and runs 20 offline tests using SQLite, local files and simulated provider responses. They cover access, input validation, concurrent sends, stale updates, recovery, approval, upload and download. `npm run validate` checks the Worker module. Neither command needs paid calls.

The hosted **27 December** run used FLUX Schnell for a blue mug and Nano Banana 2.1 for a yellow revision. The first part of the [captioned demo](client/media/demo.mp4) reconstructs that run and shortens waits. The second shows the upgraded UI in a local preview with previously generated headphones. It is not a second live generation test.

## Deployment

`scripts/local.mjs` runs the same worker with SQLite and files under .data. ChatGPT Sites uses D1 and R2. On a compatible worker host, run `npm run build`, apply `drizzle/0000_initial.sql` to an empty DB, bind DB and BUCKET and configure the server secrets. Deploy `dist/server/index.js`. No new schema migration is required for 1.1.0.

Landscape thumbnails: [desert](https://images.unsplash.com/photo-1509316785289-025f5b846b35) and [lake](https://images.unsplash.com/photo-1470770841072-f978cf4d019e) via Unsplash. Fonts: DM Sans and Space Grotesk. Icons: Lucide.

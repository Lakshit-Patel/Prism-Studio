# Prism Studio · GoStudio Product Engineering

**Version 1 — shipped:** Image creation and editing in one conversation, four models, photo uploads, saved revisions, side-by-side inspection with a draggable divider, searchable gallery, downloads, progress, clarification and cancellation. A shared reviewer login protects the workspace.

**Version 2 — priorities**
1. Separate accounts and deletion controls so private work stays private.
2. Show estimated costs before sending so people can budget, not just count requests.
3. Reconcile interrupted submissions with fal so an uncertain request can be resolved safely.
4. Add video only when the account supports it and the image workflow is reliable.

## Why compare revisions?

A product designer asks for orange headphones, not a new product. The example on the sign-in page shows a real color change. Drag the divider and look at the ear pads and shadows. They changed too. That is why **Compare** opens against the exact source by default, even if the user edited an older image. **Edit** lets them branch from the better version instead of starting again.

## What happens when a connection drops?

The server reserves a request ID before calling the fal Agent SDK. A repeated submission with that ID opens the original conversation. The browser checks the same response until it finishes. If the download fails, the server can fetch the artifact again without generating another image. If fal never confirms receipt, the app marks the request uncertain instead of guessing and spending credits twice.

## Evidence and limits

On 27 December, the hosted app created a blue mug with FLUX Schnell (1024 × 768 JPEG), then edited it to yellow using Nano Banana 2.1 (1200 × 896 PNG). Both survived reopening the conversation. The [demo](https://prism-studio-lakshit.fairybrass128.chatgpt.site/demo) replays that run and separately shows the upgraded interface with saved headphones in a local preview.

The 20 offline tests cover the application with simulated fal responses, not live quality across every model. The key is time-limited. Saved results and the public example remain usable without it. The shared request ceiling is not a spending guarantee.

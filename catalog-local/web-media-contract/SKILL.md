---
name: web-media-contract
description: Manual workflow for prominent website images, background video, animated media, blend modes, posters, responsive crops, and reduced-motion fallbacks. Use when a website direction relies on media as a structural layer rather than a simple content image.
disable-model-invocation: true
argument-hint: "[asset, hero, route, or page]"
---

# Web media contract

Media is a separately engineered layer. It must not carry essential text or become the only way the page communicates.

## Product art direction

Verify the exact model and local offer against manufacturer specs and store pages. Record photo URLs, usage scope and claim conditions including mode limits and optional accessories. Map each visual to a purpose such as recognition, scale in hand or feature proof. Define focal points and separate phone crops before layout. Inspect manufacturer overlays, edge artefacts and visible extras at actual size. Label accessories outside the offer. Review actual rendered photos for clipped controls, misleading bundles, unreadable overlays and repeated stock compositions. Never present an illustrative lifestyle shot as sample output. Keep a legible fallback if media fails.

### Crop check

Before committing to a direction, put the actual candidate photos side by side at their intended desktop and phone sizes. Mark baked labels, leader lines, model markings and accessories on the source. Check both edges of each crop including intermediate widths. If a safe crop cannot preserve recognition, switch source or composition early. Compare hero subjects across directions, including different crops of one source. Record the decision in the existing asset map.

## Create the asset contract

For each warning use one line: route / viewport / image index and hash / visible symptom / decision / matched proof. Example: product / 390 / 1 and hash / stretched kit / set auto height / checked both renders.

Record each asset in `docs/ASSET-MAP.csv`:

- id;
- route, image index, asset hash, viewport, rendered box and object position;
- advisory disposition (repair and retest, accept with visible rationale, or unresolved);
- source;
- owner/license/publication rights;
- role;
- semantic or decorative;
- desktop source;
- mobile source;
- poster/fallback;
- crop-safe area;
- focal point;
- text baked into asset;
- loading priority;
- reduced-motion behavior;
- failure behavior;
- compression/format status;
- approval status.

Account for every advisory in this map. Group identical unchanged cases by reference. Treat unintentional stretching as a defect even if the CLI exits zero. Resolve it before submission and retain the matched captures. A successful process exit alone cannot sign off media. Reject or remediate any asset that burns essential heading, CTA, navigation, or logo text into the media.

## Background video

When a background video is justified:

- use real HTML text and controls above it;
- provide a poster;
- use `muted`, `playsinline`, and `loop` only when appropriate;
- do not rely on autoplay succeeding;
- preserve the poster on failure;
- reduced-motion mode uses the poster or a materially weaker alternative;
- mobile may use a static asset when the performance or crop is poor;
- do not make video the only source of contrast or meaning;
- keep controls/accessibility requirements appropriate to whether the media is decorative or informative.

Do not automatically add a dark overlay. First test:

1. content placement;
2. local contrast treatment;
3. crop;
4. media grade;
5. then a restrained overlay if needed.

## Seamless loops

For an FFmpeg export, inspect the source with ffprobe, preserve the original and write separate outputs. Choose dimensions and bitrate from the actual display size and media budget. Remove audio from decorative loops, export a representative poster and create a mobile crop only when useful. Verify the output dimensions, duration, streams and file size, then watch the loop seam and test the poster with video blocked.

Prefer producing the loop in the asset pipeline.

For forward/reverse “boomerang” motion:

- prefer a pre-rendered forward + reverse asset;
- trim duplicate seam frames;
- use FFmpeg or the approved media pipeline;
- keep front-end playback ordinary.

Do not decode and retain large frame sequences in Canvas by default. Use it only after profiling proves the simpler asset-side solution cannot meet a real requirement.

## Transparency and background matching

Preferred order:

1. transparent export when supported;
2. exact background-color match;
3. image/video preprocessing;
4. `mix-blend-mode` as an experiment and only after cross-browser comparison.

Blend modes are not alpha removal. Revert when they distort brand colors, highlights, or text contrast.

## Crop and responsive behavior

Do not scale the desktop composition down mechanically.

Define:

- focal point;
- safe text zone;
- desktop crop;
- tablet crop;
- mobile crop or alternative asset;
- object-position rules;
- maximum allowed occlusion.

Test the real approved copy, including the longest language version.

## Performance and failure

The project must define a media budget rather than assuming “cinematic” justifies cost.

Verify:

- asset dimensions and codecs;
- poster size;
- loading priority;
- whether the Hero media delays the main content;
- no blank state on failure;
- low-bandwidth and reduced-motion fallback;
- layout stability;
- browser/device behavior.

Report the selected implementation and rejected alternatives with reasons.

## Layered parallax

Use an optional layered scene when relative depth supports the story. Start with a legible static composite and real HTML copy and actions. Map the background sightline, midground subject, foreground edges and copy-safe area together. Register the layers in one source coordinate space and give them the same cover box and crop anchor. For a different phone composition, prepare a matched set of layers or use the static composite. Match overscan to maximum layer travel and keep opaque cut edges outside the crop.

Derive each layer's transform from clamped section progress so the same position renders the same scene in either direction. Keep the static image visible while layers load and use it for a missing layer, disabled script or reduced motion. Handle changes to the motion preference during use. Use the stepped pass in `playwright-check` in both directions. Compare identical stops, crop alignment and frame edges on desktop and phone. Check around scene boundaries for flashes, review copy and CTA clearance throughout, and block a layer request to verify fallback.

For composition and QA ideas, see the pinned [Demolab parallax reference](https://github.com/google-gemini/demolab/blob/19edd061dae1c4d792928177b7b8a16f0de8e7b6/skills/nano-banana-parallax/SKILL.md#4-engineer-the-stage--elastic-framing). Local assets suffice to test the technique. Treat any asset-generation service as a separate external request.

## Scroll-controlled video

Use only where a specific scroll position needs a specific frame. Keep a meaningful poster and the answer in HTML. Start with a local seekable clip and a native video element. Verify range support and keyframe spacing in the delivery environment. Avoid preloading a whole sequence into Blob URLs. Scope progress to the section, clamp it to [0,1] and map the end to the last displayable frame, not an empty end state.

- Wait for finite duration and usable media. Coalesce pending requests to the latest target while a seek is in flight. Reconcile on completion, including rapid reversal. Pause offscreen work. Bound retries and retain the poster on timeout, missing or corrupt media.
- Honour reduced motion on load and when it changes. Cancel outstanding work and show the static explanation. On unmount cancel animation frames and fetches, remove listeners, release media and revoke owned object URLs. Ignore late completions from an earlier mount.
- Use the stepped scroll pass in `playwright-check` on desktop and mobile. Test entry, quarter, middle, three quarters, exit and reverse after layout settles. Record scroll offset, target time, presented frame time where exposed, seek latency and visible result. A seek event or a changed currentTime alone cannot establish displayed frames. Report timing error against the agreed frame budget and separate emulation from real devices.
- Repeat mount, traverse and unmount. Count active videos, callbacks, pending requests and unreleased URL bytes after each cycle. Check for continuing seeks after removal. Compare memory after warm-up where measurable. Blob payload and JS heap alone do not measure decoder or GPU memory. Test blocked media and a live preference toggle. Report unavailable evidence explicitly.

# Website QA Matrix

## 1. Content truth

- [ ] No invented client, metric, award, testimonial, date, scope, or permission.
- [ ] Every material claim matches its evidence/publication status.
- [ ] Private source material has not leaked.
- [ ] Placeholders are clearly labelled.

## 2. UX and conversion

- [ ] Primary CTA is visually and semantically clear.
- [ ] Links, buttons, navigation, forms, and return paths work.
- [ ] Each section has a distinct job.
- [ ] Approved frozen sections were not unintentionally changed.
- [ ] Ready visitors can reach the CTA. Record its position, clicks and resulting state.
- [ ] Changing a selection clears stale totals or confirmation. Test in the delivered viewer too.
- [ ] Artwork, captions and accessible names stay in sync. Reopening an overlay restores the intended state and focus.

## 3. Responsive

- [ ] For every site, before first submission or handover, inspect loaded and fallback type, real weights, spacing, wraps, clipping and CTA/image clearance. Link matched type and repair captures and note unverified faces, glyphs or weights.

Check the project matrix, commonly:

- [ ] 320 px (short phone)
- [ ] 390 px
- [ ] 768 px
- [ ] 1024 px
- [ ] 1440 px

At every width:

- [ ] no horizontal scroll;
- [ ] no copy overlap or clipping;
- [ ] media focal point remains valid;
- [ ] mobile is re-composed, not merely scaled down.
- [ ] Zoomed pattern joins and SVG references are intact.
- [ ] Header and bottom bars leave anchors, focused controls and the final content reachable.

| Version / viewport | Reproduction and expected result | Before | Fix | Retest and regression evidence |
|---|---|---|---|---|

## 4. Accessibility

- [ ] For prominent interactions, link keyboard and touch results and the slow-device fallback. If animated, link a recording or live frames showing the start, middle and finish, interruption and rapid reversal where applicable, and reduced-motion results.
- [ ] semantic structure;
- [ ] keyboard path;
- [ ] visible focus;
- [ ] contrast;
- [ ] meaningful alt text or decorative treatment;
- [ ] reduced-motion fallback;
- [ ] moving content control when required.

## 5. Media and performance

- [ ] HTML text is not baked into image/video.
- [ ] video has poster and failure fallback.
- [ ] mobile/reduced-motion behavior is defined.
- [ ] no unjustified Canvas frame buffering.
- [ ] media formats/dimensions are appropriate.
- [ ] layout is stable.
- [ ] production performance checks meet project acceptance criteria.

## 6. Brand distinctiveness

- [ ] reference roles were synthesized rather than copied.
- [ ] design does not collapse into generic card-grid/eyebrow/gradient defaults.
- [ ] one approved style thesis is visible.
- [ ] If motion is used, identify what it helps visitors understand or do.
- [ ] For multiple directions, link the rendered comparison showing how each helps visitors decide differently, including live interaction evidence where applicable.

## 7. Implementation and release

- [ ] When comparing component options, link the trial and simple control, source/version, terms, added cost and decision. If blocked, record the specific obstacle.
- [ ] lint;
- [ ] type check;
- [ ] tests;
- [ ] production build;
- [ ] metadata and language routes;
- [ ] redirects;
- [ ] browser/device checks;
- [ ] release audit findings resolved or accepted.

## 8. Field evidence and follow-up

- Route, build, engine, motion mode and private baseline path:
- Live motion per engine and input, normal vs reduced input change, middle frame, timing gaps, jump review, final state and unverified states:
- Stepped scroll where applicable, entry/change/exit screenshots, normal and reduced motion, keyboard or touch reversal and remaining gaps:
- Scroll targets vs actual offsets, initial/final height, observed bottom, repeated captures and footer/CTA visibility:
- Failed checks, manual review items, approved visual changes and retest of working and failing cases:
- If independent review was requested, link the revision and findings separately from the blind evidence. For strict review, record each reviewer's decision, open objections, the best revision and any revision that was rolled back:
- Lab profile, three runs, median and range, field data availability:
- Owner, last working version, restore test, notification and rollback path:
- Outcome, eligible sessions, duplicates, consent and cancellation test:
- Actual feedback vs proposed change, task success and scope of preference:

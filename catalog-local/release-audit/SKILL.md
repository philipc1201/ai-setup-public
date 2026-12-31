---
name: release-audit
description: Give a read-only go/no-go decision for a particular release candidate, using supplied acceptance records or in-scope verification. A question asking what a release term means only needs a definition.
---

# Release audit

Identify the acceptance criteria and the user journeys the release must support. When the user limits the review to supplied records, decide from those records alone. Attribute commands and results to the record, and name the material gaps. A working build does not clear a failure in a required user journey.

For a hands-on audit, read the acceptance and migration notes and run the relevant checks within the agreed scope. Cover clean install/build, lint/types/tests, critical paths and errors. For websites, consider responsive layout, keyboard/focus/reduced motion, metadata/canonical/languages/social/schema, forms, links/redirects, assets/performance, secrets/private-source leakage, placeholders/claims, and named rights/licenses.

Return GO, GO WITH NON-BLOCKERS, or NO-GO. Tie the decision to the evidence, distinguish supplied results from checks you ran, and say what remains unverified. Keep the review read-only.

## Multi-file delivery

For an exact folder handoff compare a trusted, frozen reference with the private staged copy before transfer. Use Python 3.11+ from this skill directory:

```sh
python3 -B scripts/compare_delivery.py "/absolute/reference" "/absolute/staged"
```

Use separate, stable, local directories with ordinary files only. Avoid symlinks, junctions, shared files, concurrent writers and untrusted roots. Compare the entire relative file set including hidden files. A rename appears as missing plus extra. Exit 0 means matching file paths and bytes, 1 lists differences and 2 means no reliable comparison. Keep filenames local. Empty directories, permissions, extended attributes and archive contents as individual members are outside this check.

Verify the actual approved versions and destination against the existing record. Matching a copy to an unverified reference proves no approval. Recheck after repackaging or changes. For a final archive check its exact bytes too. No upload, repair or publication is implied.

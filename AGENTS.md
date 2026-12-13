# Collection Atlas

- Edit the sources in `site/` and the builder in `atlas.py`. Rebuild with
  `py atlas.py build`. Keep the existing catalogue and unrelated edits intact.
  Never hand-edit a cached interface. Leave changes unstaged for review.
- Read [ANALYTICS.md](ANALYTICS.md) before changing page state, searches,
  selection, layers, map controls, related links, the privacy policy or CSP.
  The Birds website owns the only tracker, canonical pages, opt-out and
  allowlisted events. Keep its loading optional and asynchronous.
- Send fixed names only. Register a new event in the website's
  `dist/assets/analytics.js` and document it here. Prefer a single success
  hook per action. Use `data-analytics` for links handled by the shared
  listener. Exclude automatic refreshes, provisional matches and map redraws.
- Test on loopback or with the fully intercepted `tests/analytics.cjs`.
  Never send test hits to GoatCounter. Preserve the demo exclusion and
  validate the built release against the website publisher after packaging.
  Keep hosting credentials and live uploads out of routine checks.

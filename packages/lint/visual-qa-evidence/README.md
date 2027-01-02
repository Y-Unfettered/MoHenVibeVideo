# V22-LONG-B visual QA evidence (2027-01-02)

Temporary synthetic multi-subcomposition project (`project/`: intro/middle/outro,
2s each, 640x360). The middle subcomposition was deliberately rendered as a
solid-black (empty/occluded) scene for `broken`, then with real content for
`fixed`. Renders were produced locally with ffmpeg lavfi sources (native
HyperFrames render/check requires installed deps + headless Chrome, absent in
this environment — see CONTRACT proposal in PR #77 / #8).

Commands (from repo root):

```bash
bun packages/lint/scripts/visual-qa-range.ts --video render-broken.mp4 \
  --start 1 --end 5 --interval 0.5 --out broken   # exit 1
bun packages/lint/scripts/visual-qa-range.ts --video render-fixed.mp4 \
  --start 1 --end 5 --interval 0.5 --out fixed    # exit 0
bun packages/lint/scripts/visual-qa-range.ts --snapshots broken \
  --start 2 --end 3 --out snapshot-mode            # exit 1 (native still names)
```

Results: broken = 9 frames, 4 `solid-frame` errors at 2/2.5/3/3.5s (only the
injected middle scene; range [1,5] only). Fixed = 9 frames, 0 findings.
`broken/report.json` / `fixed/report.json` are the verbatim reports; PNGs are
the sampled evidence stills (downscaled to 320x180 for the repo).

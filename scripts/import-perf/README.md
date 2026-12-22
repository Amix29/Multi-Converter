# Installed import performance

Build measures the installed Windows x64 NSIS application, the test-only Apple Silicon DMG and the Linux x64 AppImage on pushes to `codex/test`, same-repository PRs from that branch and full test dispatches there. The Unix packages use the existing WebView test feature, which is excluded from release builds. Windows uses a loopback WebView2 session.

## What is timed

The driver delivers a Tauri drag-and-drop event with real local paths. Timing starts at dispatch and ends when the expected row count is present, analysis has finished and the primary action is enabled. Single files also have to match by name. This excludes the OS file picker, physical dragging, conversion, OCR inference and fixture generation. Feedback measures the first observed analysis indicator or populated list in the DOM. The longest gap between timer callbacks estimates WebView responsiveness, not frames displayed.

Each of three fresh processes imports each file twice, removing it in between. First and repeat results stay separate. Only the first item starts with a fresh process. OS disk caches are not flushed. The 1,000-file folder is added to the existing 100 rows. Both folders include nested paths and 10% audio/video.

| Input | Median time to ready |
| --- | ---: |
| Text and images | 2 s |
| Other documents and audio | 3 s |
| Video and animated GIF | 5 s |
| 100 / 1,000 additional files | 10 / 30 s |

Every extension in [the catalog](../../catalog/formats.json) needs a sample. Additional cases include a mixed PDF, animated GIF, roughly 10 MB text, Office, PDF and image files, 100 MB audio and 1 GB video. Sizes use decimal units. See [fixtures.py](fixtures.py) for exact workloads.

## Reading the result

Download `import-performance-<platform>` from Build. The JSON includes byte counts, individual timings, medians, the comparison commit and failures. Missing observations or median feedback or timer gaps above one second fail the job.

The latest successful push to `codex/test` at another revision supplies the reference if its report is retained. Without it only absolute limits apply. A median time increase must exceed both 50% and 300 ms (1 s for folders) to trigger the relative gate. Process-tree peak RSS and cumulative CPU are sampled across the suite approximately every 150 ms. Shared memory can be counted twice and short-lived children can be missed. A regression must exceed both a doubling and 300 MiB or 10 CPU seconds respectively.

Run `python scripts/import-perf/test_budgets.py` with the Python packages pinned in Build to check the decision rules. Use the full Build workflow for comparable installed measurements. Generated inputs stay in runner temporary storage.

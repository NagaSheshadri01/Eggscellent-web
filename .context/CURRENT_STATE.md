Last Completed: M5.2 (M5.2a + M5.2b; verified, pending commit; typecheck/lint/build pass, 1376/1376 tests)
Active Files: src/app/api/admin/catalog/variants/[id]/route.ts, src/app/api/admin/catalog/variants/[id]/archive/route.ts, src/app/api/admin/catalog/upload-image/route.ts, tests/unit/admin-catalog-api.test.ts, .context/MILESTONES.md, .context/CURRENT_STATE.md
Next Step: Execute M5.3 (Admin zones/slots/fees/cms/legal-profiles APIs)
Rejected Approaches: assertContentType gives 415 (spec wants 400 for upload-image, so inline check); building test multipart from a FormData stream body causes unhandled "ReadableStream is already closed" on 413 — pre-serialize to bytes.
Blockers: None

Last Completed: M3.2 (verified, pending commit; 379/379 tests, typecheck/lint/build green)
Active Files: src/app/api/addresses/route.ts, src/app/api/addresses/[id]/route.ts, src/components/map/AddressPinPicker.tsx, src/components/storefront/AddressBookClient.tsx, src/app/(storefront)/addresses/page.tsx, tests/unit/addresses.test.tsx, .context/MILESTONES.md, .context/CURRENT_STATE.md
Next Step: M3.3
Rejected Approaches: No jsdom/testing-library installed (package.json out of scope) — map logic is tested via exported createPinMap/locateWithGps with fake maplibre, not DOM rendering; overrides.postcss "^8.5.23" literal; npm audit fix --force; TS 6.x; esbuild JSX in Vitest
Blockers: None

# Hover-control regression tests

Requires Node.js 20 or later. From this directory:

~~~sh
npm ci
npx playwright install chromium
npm test
~~~

The dependency is isolated here, so the repository's build dependencies do not change. Playwright uses its bundled Chromium by default. Alternatively set BROWSER_EXECUTABLE to an installed browser executable that permits loading unpacked extensions; the preparation run used Microsoft Edge on Windows. A standard Chrome installation may reject command-line extension loading.

The options test loads ../../src as an unpacked extension in a fresh temporary profile and deletes the profile afterwards. It changes only that profile's extension storage. Initial background activity may attempt the extension's usual sieve update; the tests replace the stored sieve and use intercepted/local fixtures for their assertions. They do not use an existing browser profile or require an X account.

- options.cjs: 20 checks covering validation, defaults, save/reload/export, preservation on sieve updates, compilation, invalid input, and routing. Includes engine.cjs for all four toggle combinations, image/overlay/background classification, cache invalidation, stale replies, scope isolation, disabled parents, and Link/Res supplemental rules.
- x-regression.cjs: 13 checks using the real content resolver and wheel handler for default video albums, multiple-video selection, poster albums, overlays, single videos, supplemental priority and independent title/cover switches.
- fixtures/x-com.json: complete X.COM sieve supplied with the reported regression, retained with its original note and examples. This fixture is separate from src/data/sieve.json and does not update the bundled sieves.

The X test injects synthetic API responses and stubs rendering/UI plumbing to inspect the selected media source and album. It waits until the existing initial 500 ms wheel guard has elapsed before scrolling. Live network responses, video decoding and Firefox extension runtime are outside these tests.

In addition to these checks, run npm ci and npm run build at the repository root to build Chrome and Firefox artifacts.

# Run Predictor — engine, adapters and prototype

Design, screens, routes and build order: [`../utilities.md`](../utilities.md).

```
src/engine.ts        soft-string tension / stretch / cable-head / tractor pull / limits / special calc / warnings
src/adapters.ts      hub rows (jobs.toolstring, wg_wires + wire_specs, wells) -> engine input
src/rpr.ts           SmartMonitor .rpr writer / reader
src/units.ts         ft/lb/in/pcf <-> m/kg/kg/m3, solid-wire defaults
src/engine.test.ts   golden test against fixtures/LOC1_WELL1.rpr (SmartOffice output)
prototype.html       the full screen as a single file, same engine in JavaScript
```

Run the tests from any folder that has `vitest` and `typescript` installed:

```
npx tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution Bundler --skipLibCheck src/*.ts
npx vitest run
```

Target location in the app: `src/shared/runPredictor/` (shared by the Worker and the browser, like `src/shared/metrics`).

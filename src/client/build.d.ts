/** The build id Vite writes in at build time ("dev" when serving locally). */
declare const __APP_BUILD__: string;
/** package.json's version. */
declare const __APP_VERSION__: string;

/** Style sheets imported for their effect (Vite bundles them). */
declare module '*.css';

/** A file's text, bundled by Vite (the Deployment Simulation manual, 6z.91). */
declare module '*.html?raw' {
  const text: string;
  export default text;
}

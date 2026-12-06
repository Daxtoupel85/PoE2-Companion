/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" in test builds (private channel, set by scripts/release.mjs) */
  readonly VITE_POE2C_TEST?: string;
}

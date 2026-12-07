declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;
// Compiled in from variants.json by the webpack configs (scripts/variants.mjs).
declare const TMM_DISPLAY_NAME: string;
declare const TMM_APP_NAME: string;
declare const TMM_ICON: string;
declare const TMM_FORMER_SHORTCUTS: { companyName: string; productName: string }[];
declare const TMM_APP_USER_MODEL_ID: string;
declare const TMM_USER_DATA_DIR: string;
declare const TMM_GITHUB_REPOSITORY: string;

declare const TMM_SERVICE_URL: string;

declare module '*.jpg' {
  const url: string;
  export default url;
}

declare const __APP_ENV__: string;

/** Which environment this build is for: local, preview, dev, sit, uat or prod. Set at build time. */
export const APP_ENV: string = typeof __APP_ENV__ === 'string' ? __APP_ENV__ : 'prod';
export const IS_PROD = APP_ENV === 'prod';

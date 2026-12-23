/** The four environments, in promotion order: dev, then sit, then uat, then prod. */
export const ENVIRONMENTS = ['dev', 'sit', 'uat', 'prod'] as const;
export type AppEnv = (typeof ENVIRONMENTS)[number];

/** Which long-lived Git branch feeds which environment. */
export const BRANCH_TO_ENV: Readonly<Record<string, AppEnv>> = { dev: 'dev', sit: 'sit', uat: 'uat', main: 'prod' };

export type EnvInputs = {
  /** VITE_APP_ENV, when someone sets it on purpose (Docker build argument, CI). */
  explicit?: string | undefined;
  /** The Git branch being built (Vercel, GitHub Actions). */
  branch?: string | undefined;
  /** True when a hosting platform is building a branch preview. */
  isPreview?: boolean | undefined;
  /** True for `vite` (the dev server), false for a build. */
  serving?: boolean | undefined;
};

/** Name of the environment this build is for. `local` and `preview` are not promotion stages. */
export function resolveAppEnv(i: EnvInputs): AppEnv | 'local' | 'preview' {
  const explicit = i.explicit?.trim().toLowerCase();
  if (explicit && (ENVIRONMENTS as readonly string[]).includes(explicit)) return explicit as AppEnv;
  if (i.serving) return 'local';
  if (i.branch) {
    const mapped = BRANCH_TO_ENV[i.branch];
    if (mapped) return mapped;
    return 'preview';
  }
  return i.isPreview ? 'preview' : 'prod';
}

/** Short label for the header chip and the installed app name. Empty for prod. */
export function envLabel(env: string): string {
  return env === 'prod' ? '' : env.toUpperCase();
}

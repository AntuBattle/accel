/**
 * A setting an environment variable names. Accel's name for a setting is
 * `ACCEL_<NAME>`; Infinitary's `INFINITARY_<NAME>` and Firstmate 3000's
 * `FM3000_<NAME>` keep reading, so upstream's tests, scripts and the values
 * the app hands its own task commands still work. The first name set wins,
 * even when it is empty: a deliberately empty value keeps its meaning.
 */
export const SETTING_PREFIXES = ["ACCEL_", "INFINITARY_", "FM3000_"] as const;

export function settingFrom(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  for (const prefix of SETTING_PREFIXES) {
    const value = env[`${prefix}${name}`];
    if (value !== undefined) return value;
  }
  return undefined;
}

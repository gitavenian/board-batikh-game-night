/**
 * Game settings: every number is a default with an allowed range (decisions.md working rules).
 * Every setup starts from the game's defaults (design.md Topic 5).
 */
export type SettingSpec =
  | { kind: 'int'; default: number; min: number; max: number; step?: number }
  /** Seconds, with optional "No limit" (design.md Topic 6). */
  | { kind: 'seconds'; default: number | 'noLimit'; min: number; max: number; allowNoLimit: boolean; /** Phone/laptop live timer controls (2026-12-14): same wording + step as the game's setup screen. */ label?: string; step?: number }
  /** testNightOnly: may be switched on only in a Test Night (server-enforced at setup and at start). */
  | { kind: 'bool'; default: boolean; testNightOnly?: boolean }
  | { kind: 'enum'; default: string; options: readonly string[] };

export type SettingsSpec = Record<string, SettingSpec>;

/** Keys of switched-on settings that are allowed only in Test Nights (e.g. Sounds Fishy practice mode). */
export function testOnlySettingsOn(spec: SettingsSpec, values: Record<string, unknown>): string[] {
  return Object.entries(spec).filter(([k, s]) => s.kind === 'bool' && s.testNightOnly && values[k] === true).map(([k]) => k);
}
export type SettingValue = number | boolean | string;
export type SettingsValues = Record<string, SettingValue>;

export function defaultSettings(spec: SettingsSpec): SettingsValues {
  return Object.fromEntries(Object.entries(spec).map(([key, s]) => [key, s.default]));
}

export type SettingCheck = { ok: true; value: SettingValue } | { ok: false; message: string };

export function checkSetting(spec: SettingsSpec, key: string, value: unknown): SettingCheck {
  const s = spec[key];
  if (!s) return { ok: false, message: `Unknown setting "${key}"` };
  switch (s.kind) {
    case 'bool':
      return typeof value === 'boolean' ? { ok: true, value } : { ok: false, message: `${key} must be on/off` };
    case 'enum':
      return typeof value === 'string' && s.options.includes(value)
        ? { ok: true, value }
        : { ok: false, message: `${key} must be one of ${s.options.join(', ')}` };
    case 'int':
      if (typeof value !== 'number' || !Number.isInteger(value) || value < s.min || value > s.max) {
        return { ok: false, message: `${key} must be a whole number from ${s.min} to ${s.max}` };
      }
      return { ok: true, value };
    case 'seconds':
      if (value === 'noLimit') {
        return s.allowNoLimit ? { ok: true, value } : { ok: false, message: `${key} has no "No limit" option` };
      }
      if (typeof value !== 'number' || !Number.isInteger(value) || value < s.min || value > s.max) {
        return { ok: false, message: `${key} must be ${s.min}–${s.max} seconds${s.allowNoLimit ? ' or No limit' : ''}` };
      }
      return { ok: true, value };
  }
}

/** Applies one setting change to a settings object (returns a new object or an error). */
export function changeSetting(
  spec: SettingsSpec,
  current: SettingsValues,
  key: string,
  value: unknown,
): { ok: true; settings: SettingsValues } | { ok: false; message: string } {
  const check = checkSetting(spec, key, value);
  return check.ok ? { ok: true, settings: { ...current, [key]: check.value } } : check;
}

/** Converts a 'seconds' setting value to a timer setting in ms. */
export function secondsToTimer(value: SettingValue | undefined): number | 'noLimit' {
  if (value === 'noLimit') return 'noLimit';
  if (typeof value !== 'number') throw new Error(`Not a seconds setting: ${String(value)}`);
  return value * 1000;
}

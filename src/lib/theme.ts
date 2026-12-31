export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type AccentPreset = 'copper' | 'champagne' | 'terracotta' | 'burgundy' | 'slate';
export type DensityMode = 'comfortable' | 'compact' | 'spacious';
export type TextScale = 'small' | 'standard' | 'large';
export type SidebarMode = 'expanded' | 'collapsed' | 'remember';
export type MotionMode = 'standard' | 'reduced';
export type BackgroundStyle = 'warm_paper' | 'clean_white' | 'soft_neutral' | 'graphite' | 'deep_charcoal';

export interface AppearancePreferences {
  theme: ThemeMode;
  accent: AccentPreset;
  density: DensityMode;
  textScale: TextScale;
  sidebarMode: SidebarMode;
  sidebarCollapsed: boolean;
  motion: MotionMode;
  background: BackgroundStyle;
}

export const DEFAULT_PREFERENCES: AppearancePreferences = {
  theme: 'light',
  accent: 'copper',
  density: 'comfortable',
  textScale: 'standard',
  sidebarMode: 'remember',
  sidebarCollapsed: false,
  motion: 'standard',
  background: 'warm_paper',
};

export const PREFS_STORAGE_PREFIX = 'meridian_bms_prefs_v2';
export const PREFS_ACTIVE_UID_KEY = 'meridian_bms_active_uid';

export interface AccentMeta {
  id: AccentPreset;
  label: string;
  description: string;
  swatchLight: string;
  swatchDark: string;
}

export const ACCENT_PRESETS: AccentMeta[] = [
  {
    id: 'copper',
    label: 'Signature Copper',
    description: 'Warm architectural copper',
    swatchLight: '#A96940',
    swatchDark: '#D49A6D',
  },
  {
    id: 'champagne',
    label: 'Champagne Gold',
    description: 'Refined muted brass',
    swatchLight: '#9A7835',
    swatchDark: '#D4B46A',
  },
  {
    id: 'terracotta',
    label: 'Warm Terracotta',
    description: 'Earthy editorial clay',
    swatchLight: '#A8523A',
    swatchDark: '#DA846A',
  },
  {
    id: 'burgundy',
    label: 'Soft Burgundy',
    description: 'Restrained executive wine',
    swatchLight: '#7E3F4B',
    swatchDark: '#C98290',
  },
  {
    id: 'slate',
    label: 'Slate Neutral',
    description: 'Understated monochrome steel',
    swatchLight: '#494E54',
    swatchDark: '#A8B0B8',
  },
];

export interface BackgroundMeta {
  id: BackgroundStyle;
  label: string;
  recommendedFor: ResolvedTheme;
  swatch: string;
}

export const BACKGROUND_PRESETS: BackgroundMeta[] = [
  { id: 'warm_paper', label: 'Warm Paper', recommendedFor: 'light', swatch: '#F6F4EF' },
  { id: 'clean_white', label: 'Clean White', recommendedFor: 'light', swatch: '#FAF9F6' },
  { id: 'soft_neutral', label: 'Soft Neutral', recommendedFor: 'light', swatch: '#ECEAE3' },
  { id: 'graphite', label: 'Graphite', recommendedFor: 'dark', swatch: '#1C1C1A' },
  { id: 'deep_charcoal', label: 'Deep Charcoal', recommendedFor: 'dark', swatch: '#121210' },
];

const VALID_THEMES: ThemeMode[] = ['light', 'dark', 'system'];
const VALID_ACCENTS: AccentPreset[] = ['copper', 'champagne', 'terracotta', 'burgundy', 'slate'];
const VALID_DENSITIES: DensityMode[] = ['comfortable', 'compact', 'spacious'];
const VALID_SCALES: TextScale[] = ['small', 'standard', 'large'];
const VALID_SIDEBAR_MODES: SidebarMode[] = ['expanded', 'collapsed', 'remember'];
const VALID_MOTION: MotionMode[] = ['standard', 'reduced'];
const VALID_BACKGROUNDS: BackgroundStyle[] = ['warm_paper', 'clean_white', 'soft_neutral', 'graphite', 'deep_charcoal'];

export function sanitizePreferences(raw: unknown): AppearancePreferences {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PREFERENCES };
  const input = raw as Record<string, unknown>;
  return {
    theme: VALID_THEMES.includes(input.theme as ThemeMode) ? (input.theme as ThemeMode) : DEFAULT_PREFERENCES.theme,
    accent: VALID_ACCENTS.includes(input.accent as AccentPreset) ? (input.accent as AccentPreset) : DEFAULT_PREFERENCES.accent,
    density: VALID_DENSITIES.includes(input.density as DensityMode) ? (input.density as DensityMode) : DEFAULT_PREFERENCES.density,
    textScale: VALID_SCALES.includes(input.textScale as TextScale) ? (input.textScale as TextScale) : DEFAULT_PREFERENCES.textScale,
    sidebarMode: VALID_SIDEBAR_MODES.includes(input.sidebarMode as SidebarMode)
      ? (input.sidebarMode as SidebarMode)
      : DEFAULT_PREFERENCES.sidebarMode,
    sidebarCollapsed: typeof input.sidebarCollapsed === 'boolean' ? input.sidebarCollapsed : DEFAULT_PREFERENCES.sidebarCollapsed,
    motion: VALID_MOTION.includes(input.motion as MotionMode) ? (input.motion as MotionMode) : DEFAULT_PREFERENCES.motion,
    background: VALID_BACKGROUNDS.includes(input.background as BackgroundStyle)
      ? (input.background as BackgroundStyle)
      : DEFAULT_PREFERENCES.background,
  };
}

export function resolveThemeMode(mode: ThemeMode, systemPrefersDark: boolean): ResolvedTheme {
  if (mode === 'system') return systemPrefersDark ? 'dark' : 'light';
  return mode;
}

/**
 * Prevents unreadable contrast combinations when switching theme modes:
 * light mode only renders light background styles, dark mode only renders dark background styles.
 */
export function resolveBackgroundStyle(style: BackgroundStyle, resolvedTheme: ResolvedTheme): BackgroundStyle {
  const isDarkBg = style === 'graphite' || style === 'deep_charcoal';
  if (resolvedTheme === 'dark' && !isDarkBg) return 'graphite';
  if (resolvedTheme === 'light' && isDarkBg) return 'warm_paper';
  return style;
}

export function getPrefsStorageKey(uid?: string | null): string {
  return uid ? `${PREFS_STORAGE_PREFIX}:${uid}` : `${PREFS_STORAGE_PREFIX}:guest`;
}

export interface ChartPalette {
  primary: string;
  secondary: string;
  muted: string;
  grid: string;
  axisText: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  areaFill: string;
}

export function getChartPalette(resolvedTheme: ResolvedTheme, accent: AccentPreset): ChartPalette {
  const meta = ACCENT_PRESETS.find((a) => a.id === accent) || ACCENT_PRESETS[0];
  if (resolvedTheme === 'dark') {
    return {
      primary: meta.swatchDark,
      secondary: '#B5B0A5',
      muted: '#6E6A61',
      grid: '#33302A',
      axisText: '#9C978C',
      tooltipBg: '#282721',
      tooltipBorder: '#3E3A33',
      tooltipText: '#F2F0EA',
      areaFill: `${meta.swatchDark}33`,
    };
  }
  return {
    primary: meta.swatchLight,
    secondary: '#26241F',
    muted: '#98948B',
    grid: '#E8E4DB',
    axisText: '#77746C',
    tooltipBg: '#FFFFFF',
    tooltipBorder: '#E5E1D8',
    tooltipText: '#26241F',
    areaFill: `${meta.swatchLight}24`,
  };
}

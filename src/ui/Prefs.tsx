import { Icon } from './Icon.tsx';
import { LANGS, useI18n } from './i18n.ts';
import { THEMES, setTheme, useTheme } from './theme.ts';

/** Language buttons (main page and in-game); the choice is remembered on this device. */
export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <div className="seg small" role="radiogroup" aria-label={t('prefs.language')}>
      {LANGS.map((l) => (
        <button key={l.id} role="radio" aria-checked={lang === l.id} className={lang === l.id ? 'on' : ''} data-testid={`lang-${l.id}`} onClick={() => setLang(l.id)}>
          {l.label}
        </button>
      ))}
    </div>
  );
}

/** The three looks. Each option is drawn in its own theme, so the choice previews itself. */
export function ThemeSwitch() {
  const { t } = useI18n();
  const theme = useTheme();
  return (
    <div className="theme-switch" role="radiogroup" aria-label={t('prefs.theme')}>
      <Icon name="palette" />
      {THEMES.map((id) => (
        <button key={id} role="radio" aria-checked={theme === id} data-theme={id} className={`theme-opt ${theme === id ? 'on' : ''}`} data-testid={`theme-${id}`} onClick={() => setTheme(id)}>
          {t(`theme.${id}`)}
        </button>
      ))}
    </div>
  );
}

export function Prefs() {
  return (
    <div className="prefs">
      <ThemeSwitch />
      <LanguageSwitch />
    </div>
  );
}

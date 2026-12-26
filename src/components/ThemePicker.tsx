import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/index.tsx";
import { applyTheme, readTheme, THEME_NAMES, THEMES, writeTheme } from "../lib/theme.ts";
import type { Theme } from "../lib/theme.ts";

export function ThemePicker() {
  const { t } = useI18n();
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div className="themes" ref={box}>
      <button type="button" className="theme-button" aria-expanded={open} aria-label={`${t.app.theme}: ${THEME_NAMES[theme]}`} title={t.app.theme} onClick={() => setOpen(!open)}>
        <i className="theme-dot" data-theme={theme} />
      </button>
      {open && (
        <div className="theme-menu" role="group" aria-label={t.app.theme}>
          {THEMES.map((one) => (
            <button key={one} type="button" aria-pressed={one === theme} onClick={() => { setTheme(one); writeTheme(one); setOpen(false); }}>
              <i className="theme-dot" data-theme={one} /> {THEME_NAMES[one]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

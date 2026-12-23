import { createContext, useContext } from "react";
import { useI18n } from "../i18n/index.tsx";
import type { Marks } from "../lib/storage.ts";

export const MarksContext = createContext<Marks & { toggle: (list: keyof Marks, chartID: string) => void }>({
  favourites: new Set(), hidden: new Set(), toggle: () => {},
});

export function StarButton({ chartID }: { chartID: string }) {
  const { t } = useI18n();
  const { favourites, toggle } = useContext(MarksContext);
  const on = favourites.has(chartID);
  return (
    <button type="button" className="star" aria-pressed={on} aria-label={on ? t.marks.del : t.marks.add}
      onClick={() => toggle("favourites", chartID)}>{on ? "★" : "☆"}</button>
  );
}

export function MarkButtons({ chartID }: { chartID: string }) {
  const { t } = useI18n();
  const { favourites, hidden, toggle } = useContext(MarksContext);
  return (
    <div className="mark-buttons">
      <button type="button" className="ghost" aria-pressed={favourites.has(chartID)} onClick={() => toggle("favourites", chartID)}>
        {favourites.has(chartID) ? t.marks.isFavourite : t.marks.favourite}
      </button>
      <button type="button" className="ghost" aria-pressed={hidden.has(chartID)} onClick={() => toggle("hidden", chartID)}>
        {hidden.has(chartID) ? t.marks.isHidden : t.marks.hide}
      </button>
    </div>
  );
}

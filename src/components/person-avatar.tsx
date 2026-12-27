"use client";

import { useI18n } from "@/i18n/client";

/** One steady colour per person, so the same face is easy to spot across the board. */
const COLORS = [
  "bg-sky-500/20 text-sky-800 dark:text-sky-300",
  "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300",
  "bg-amber-500/25 text-amber-800 dark:text-amber-300",
  "bg-rose-500/20 text-rose-800 dark:text-rose-300",
  "bg-indigo-500/20 text-indigo-800 dark:text-indigo-300",
  "bg-lime-500/25 text-lime-800 dark:text-lime-300",
  "bg-fuchsia-500/20 text-fuchsia-800 dark:text-fuchsia-300",
  "bg-cyan-500/20 text-cyan-800 dark:text-cyan-300",
];

/** First letters of the first and the last name. */
function initials(name: string, intlLocale: string): string {
  const words = name.trim().split(/\s+/);
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0]];
  // Array.from keeps a letter outside the BMP whole.
  return picked.map((word) => Array.from(word)[0]?.toLocaleUpperCase(intlLocale) ?? "").join("");
}

/** A person's initials in a circle; decorative, since the name stands next to it. */
export function PersonAvatar({ id, name, size = "sm" }: { id: number; name: string; size?: "sm" | "md" }) {
  const { intlLocale } = useI18n();
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold select-none ${
        size === "md" ? "size-7 text-[11px]" : "size-5 text-[9px]"
      } ${COLORS[id % COLORS.length]}`}
    >
      {initials(name, intlLocale)}
    </span>
  );
}

"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/i18n/client";

/** Copies `value` (or what it returns when pressed) and says so for a moment. */
export function CopyButton({ value, label }: { value: string | (() => string); label?: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : Copy;
  const copy = () =>
    void navigator.clipboard?.writeText(typeof value === "string" ? value : value()).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });

  if (label) {
    return (
      <button type="button" className="btn btn-outline" onClick={copy}>
        <Icon className="size-4" /> {copied ? t("common.copied") : label}
      </button>
    );
  }
  return (
    <button
      type="button"
      className="icon-btn size-6 shrink-0"
      title={copied ? t("common.copied") : t("common.copy")}
      aria-label={t("common.copy")}
      onClick={copy}
    >
      <Icon className="size-3.5" />
    </button>
  );
}

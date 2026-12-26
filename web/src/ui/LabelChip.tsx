import { useMemo, type ReactNode } from "react";
import type { LabelColour } from "@claudia/shared";
import { Link } from "wouter";
import { useLabels } from "../data/queries";
import { colourMap } from "../lib/labelColours";
import { labelSearchHref } from "../lib/labelSearch";

/** Looks up a label's colour by name (any case): undefined for the default grey, or before the labels load. */
export function useLabelColour(): (name: string) => LabelColour | undefined {
  const labels = useLabels().data;
  const map = useMemo(() => colourMap(labels ?? []), [labels]);
  return (name) => map.get(name.toLowerCase());
}

/**
 * A label as a chip in its colour. With `search`, it links to the Search screen for that label. `children` come after
 * the name (such as a remove button); without any, the whole chip is the link.
 */
export function LabelChip({ name, color, as: Tag = "span", className, search = false, children }: {
  name: string;
  color: LabelColour | undefined | null;
  as?: "span" | "li";
  className?: string;
  search?: boolean;
  children?: ReactNode;
}) {
  const chip = { className: ["chip", className].filter(Boolean).join(" "), "data-color": color ?? undefined };
  if (search && !children) return <Link href={labelSearchHref(name)} {...chip}>{name}</Link>;
  return (
    <Tag {...chip}>
      {search ? <Link href={labelSearchHref(name)}>{name}</Link> : name}
      {children}
    </Tag>
  );
}

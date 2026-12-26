import type { List } from "@claudia/shared";
import { Link } from "wouter";

/** A list's address (the Inbox has its own). Undefined for a list we don't have. */
export const listHref = (list: List | undefined) => list && (list.inbox ? "/inbox" : `/list/${list.id}`);

/** A list's name, linking to it. */
export function ListLink({ list }: { list: List }) {
  return <Link href={listHref(list)!} className="list-link">{list.name}</Link>;
}

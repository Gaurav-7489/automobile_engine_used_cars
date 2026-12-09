"use client";

import NextLink from "next/link";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { useContext, type ComponentProps } from "react";
import { turnTo } from "../lib/page-transition";

/** next/link with page turns: every in-app link slides to its page instead of blinking. Same props as next/link. */
export default function Link({ onNavigate, ...props }: ComponentProps<typeof NextLink>) {
  // Outside the app router (static rendering, tests) there is no router: the link then behaves exactly like next/link.
  const router = useContext(AppRouterContext);
  return (
    <NextLink
      {...props}
      onNavigate={(event) => {
        onNavigate?.(event);
        const href = typeof props.href === "string" ? props.href : null;
        if (!href || !router) return;
        const replace = Boolean(props.replace);
        if (turnTo(href, (to) => (replace ? router.replace(to, { scroll: props.scroll }) : router.push(to, { scroll: props.scroll })))) event.preventDefault();
      }}
    />
  );
}

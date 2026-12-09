"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { pageShown } from "../lib/page-transition";

/** Tells a running page turn that the new page is on screen. */
export function PageTransitions() {
  const pathname = usePathname();
  useEffect(() => { pageShown(); }, [pathname]);
  return null;
}

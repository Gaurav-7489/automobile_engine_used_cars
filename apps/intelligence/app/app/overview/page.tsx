import type { Metadata } from "next";
import { Desk } from "@/components/desk/desk";

export const metadata: Metadata = { title: "Home" };

export default function Page() {
  return <Desk />;
}

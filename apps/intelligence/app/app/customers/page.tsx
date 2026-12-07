import type { Metadata } from "next";
import { CustomersPage } from "@/components/customers/customers-page";

export const metadata: Metadata = { title: "Customer profiles" };

export default function Page() {
  return <CustomersPage />;
}

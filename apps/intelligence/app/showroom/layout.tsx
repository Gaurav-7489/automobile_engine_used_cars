import Link from "../../components/link";
import type { Metadata } from "next";
import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/theme";
import { SAMPLE_NOTICE } from "@/lib/showroom";
import { SUPPORT_EMAIL } from "@/lib/support";

export const metadata: Metadata = { title: { default: "Showroom", template: "%s | VandLabs Showroom" }, description: "Browse the VandLabs sample showroom." };

export default function ShowroomLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="showroom">
      <div className="ambient" aria-hidden="true" />
      <header className="sr-header">
        <Link href="/showroom" className="sr-brand" aria-label="VandLabs showroom home"><Brand sub={false} /></Link>
        <nav aria-label="Showroom" className="sr-nav">
          <Link href="/showroom">Home</Link>
          <Link href="/showroom/discover">Discover</Link>
          <Link href="/showroom/inventory">Inventory</Link>
          <Link href="/showroom/saved">Saved</Link>
        </nav>
        <ThemeToggle />
        <Link href="/login" className="btn btn-primary btn-sm">Dealer sign in</Link>
      </header>
      <div role="note" className="sr-notice">{SAMPLE_NOTICE}</div>
      <main id="content" tabIndex={-1} className="sr-main">{children}</main>
      <footer className="sr-footer">
        <span className="meta">Sample showroom · Listing by VandLabs</span>
        <span><Link href="/info/privacy">Privacy</Link> / <Link href="/info/terms">Terms</Link> / <Link href="/showroom/contact">Contact</Link> / <Link href="/info/support">Support</Link> / <a href={`mailto:${SUPPORT_EMAIL}?subject=Showroom%20feedback`}>Feedback</a></span>
      </footer>
    </div>
  );
}

import Link from "../components/link";
import { Brand } from "@/components/brand";

export default function NotFound() {
  return (
    <div className="landing nf-page">
      <header className="landing-header"><Brand sub={false} href="/" /><span /><Link href="/login" className="btn nf-signin">Sign in</Link></header>
      <main id="content" tabIndex={-1} className="nf-main">
        <h1 className="h1" id="page-title">This page is not available</h1>
        <p className="muted">The page does not exist, or you do not have access to it. Private records look the same either way.</p>
        <div className="row-flex"><Link href="/app/overview" className="btn btn-primary">Go to Overview</Link><Link href="/" className="btn">Home</Link></div>
      </main>
    </div>
  );
}

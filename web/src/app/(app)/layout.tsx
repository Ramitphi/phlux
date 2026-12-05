import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/Logo';
import { WalletButton } from '@/components/WalletButton';

const NAV = [
  { href: '/invest', label: 'Invest' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/activity', label: 'Activity' },
  { href: '/policy', label: 'Policy' },
  { href: '/onboard', label: 'Onboard' },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b-2 border-line bg-panel">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-6">
            <Link href="/" aria-label="Phlux home">
              <Logo />
            </Link>
            <nav className="flex flex-wrap text-sm font-medium">
              {NAV.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  className="border border-transparent px-3 py-2 text-muted hover:border-line hover:text-ink"
                >
                  {n.label}
                </Link>
              ))}
            </nav>
          </div>
          <WalletButton />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
      <footer className="border-t-2 border-line bg-panel py-4 text-center text-xs text-muted">
        Tokenized stocks not available to US persons. Not financial advice.
      </footer>
    </div>
  );
}

import Link from 'next/link';
import type { ReactNode } from 'react';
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
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-6">
            <Link href="/" className="font-mono text-lg font-semibold tracking-tight">
              phlux<span className="text-accent">.</span>
            </Link>
            <nav className="flex gap-4 text-sm text-muted">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className="hover:text-white">
                  {n.label}
                </Link>
              ))}
            </nav>
          </div>
          <WalletButton />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
      <footer className="border-t border-line py-4 text-center text-xs text-muted">
        Tokenized stocks not available to US persons. Not financial advice.
      </footer>
    </div>
  );
}

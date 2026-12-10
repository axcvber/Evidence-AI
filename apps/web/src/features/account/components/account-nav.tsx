'use client';

import { ROUTES } from '@evidence/shared';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const links = [
  { href: ROUTES.ACCOUNT.PROFILE, label: 'Profile' },
  { href: ROUTES.ACCOUNT.SECURITY, label: 'Security' },
  { href: ROUTES.ACCOUNT.SESSIONS, label: 'Sessions' },
];

export function AccountNav() {
  const pathname = usePathname();
  return (
    <nav className="flex gap-1 md:flex-col">
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className={cn(
            'rounded-md px-3 py-2 text-sm transition-colors',
            // The same selected state as the workspace sidebar.
            pathname === link.href
              ? 'bg-accent font-medium text-accent-foreground'
              : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
          )}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

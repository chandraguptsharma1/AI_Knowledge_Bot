'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

// Only pages that are actually implemented appear in navigation.
const NAV = [
  { href: '/', label: 'Dashboard', icon: '◎' },
  { href: '/trends', label: 'Trends', icon: '✦' },
  { href: '/research', label: 'Research', icon: 'R' },
  { href: '/ai', label: 'AI Config', icon: 'AI' },
  { href: '/pipeline', label: 'Pipeline', icon: '▤' },
  { href: '/render', label: 'Render', icon: '▶' },
  { href: '/assets', label: 'Assets', icon: '◈' },
  { href: '/bots', label: 'Bots', icon: '⚙' },
  { href: '/activity', label: 'Activity', icon: '≋' },
  { href: '/settings', label: 'Settings', icon: '☰' },
];

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [user, setUser] = useState<{ email: string; role: string }>();

  useEffect(() => {
    api<{ user: { email: string; role: string } }>('/api/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => {
        window.location.href = '/login';
      });
  }, []);

  const isActive = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    window.location.href = '/login';
  }

  if (!user) return <div className="login-wrap"><div className="faint">Loading studio…</div></div>;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">K</div>
          <div>
            <div className="brand-name">The Knowledge Tales</div>
            <div className="brand-sub">Studio</div>
          </div>
        </div>
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className={`nav-link ${isActive(n.href) ? 'active' : ''}`}>
            <span className="nav-icon">{n.icon}</span>
            {n.label}
          </Link>
        ))}
        <div className="sidebar-foot">
          <div style={{ color: 'var(--text-dim)' }}>{user.email}</div>
          <div className="row between" style={{ marginTop: 6 }}>
            <span className="badge dim">{user.role}</span>
            <button className="btn sm" onClick={logout}>Sign out</button>
          </div>
        </div>
      </aside>
      <main className="main">{children}</main>
      <nav className="tabbar">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className={`tab ${isActive(n.href) ? 'active' : ''}`}>
            <span className="tab-icon">{n.icon}</span>
            {n.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

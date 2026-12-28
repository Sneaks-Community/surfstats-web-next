'use client';

import Link from '@/components/Link';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Activity, Search, Menu, X, ChevronDown } from 'lucide-react';
import { ThemeToggle } from '@/components/ThemeToggle';
import { SearchDropdown } from '@/components/SearchDropdown';

const navLinks = [
  { href: '/', label: 'Dashboard' },
  { 
    href: '/players', 
    label: 'Players',
    children: [
      { href: '/players', label: 'All Players' },
      { href: '/players/countries', label: 'Countries' },
    ]
  },
  { href: '/maps', label: 'Maps' },
  { href: '/servers', label: 'Servers' },
];

export function Navigation({ siteName, showServers }: { siteName: string; showServers: boolean }) {
  const links = showServers ? navLinks : navLinks.filter((link) => link.href !== '/servers');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobilePlayersExpanded, setMobilePlayersExpanded] = useState(false);
  // Hover alone would keep the panel open after a child click, since the pointer is still on it
  const [dropdownDismissed, setDropdownDismissed] = useState(false);
  // Opened by the chevron, for touch and keyboard; hover opens the panel on its own.
  const [panelOpen, setPanelOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelButtonRef = useRef<HTMLButtonElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  // Escape closes the open mobile menu and hands focus back to its button.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMobileMenuOpen(false);
      menuButtonRef.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  // A tap or focus anywhere else closes the Players panel.
  useEffect(() => {
    if (!panelOpen) return;
    const onOutside = (e: Event) => {
      if (!panelRef.current?.contains(e.target as Node)) setPanelOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [panelOpen]);

  const setPanel = (open: boolean) => {
    setPanelOpen(open);
    setDropdownDismissed(!open);
  };

  // Escape hides the Players panel; focus on a child link moves to the button first, since
  // hiding the panel would drop it.
  const dismissPanelOnEscape = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape') return;
    if (e.currentTarget.closest('#players-panel')) panelButtonRef.current?.focus();
    setPanel(false);
  };

  const isActive = (href: string) => {
    return pathname === href;
  };

  const isParentActive = (href: string) => {
    if (href === '/') return pathname === '/';
    return pathname === href || pathname.startsWith(href + '/');
  };

  return (
    <nav className="bg-background-secondary border-b border-border sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo and desktop nav */}
          <div className="flex items-center">
            <Link href="/" className="flex-shrink-0 flex items-center gap-2">
              <Activity className="h-8 w-8 text-primary" />
              <span className="text-text font-bold text-xl tracking-tight">{siteName}</span>
            </Link>
            <div className="hidden lg:block ml-10">
              <div className="flex items-baseline space-x-4">
                {links.map((link) => (
                  link.children ? (
                    <div
                      key={link.href}
                      ref={panelRef}
                      className="group relative"
                    >
                      <div
                        className={`inline-flex items-center rounded-md text-sm font-medium transition-colors ${
                          isParentActive(link.href)
                            ? 'text-text bg-surface-hover'
                            : 'text-text-muted hover:bg-surface-hover hover:text-text'
                        }`}
                      >
                        <Link
                          href={link.href}
                          onMouseEnter={() => setDropdownDismissed(false)}
                          onClick={() => setPanel(false)}
                          onKeyDown={dismissPanelOnEscape}
                          className="rounded-l-md py-2 pl-3 pr-1"
                        >
                          {link.label}
                        </Link>
                        <button
                          ref={panelButtonRef}
                          type="button"
                          onMouseEnter={() => setDropdownDismissed(false)}
                          onClick={() => setPanel(!panelOpen)}
                          onKeyDown={dismissPanelOnEscape}
                          aria-label={`${link.label} menu`}
                          aria-expanded={panelOpen}
                          aria-controls="players-panel"
                          className="rounded-r-md py-2.5 pr-3 cursor-pointer"
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                      </div>
                      
                      {/* Panel uses visibility so its links leave the tab order until shown */}
                      <div
                        id="players-panel"
                        className={`absolute left-0 mt-0 w-48 rounded-md shadow-lg bg-surface border border-border ${
                          panelOpen ? 'visible' : `invisible ${dropdownDismissed ? '' : 'group-hover:visible'}`
                        }`}
                      >
                        <div className="py-1">
                          {link.children.map((child) => (
                            <Link
                              key={child.href}
                              href={child.href}
                              onClick={() => setPanel(false)}
                              onKeyDown={dismissPanelOnEscape}
                              aria-current={isActive(child.href) ? 'page' : undefined}
                              className={`block px-4 py-2 text-sm transition-colors ${
                                isActive(child.href)
                                  ? 'text-primary bg-surface-hover'
                                  : 'text-text-muted hover:bg-surface-hover hover:text-text'
                              }`}
                            >
                              {child.label}
                            </Link>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <Link
                      key={link.href}
                      href={link.href}
                      aria-current={isActive(link.href) ? 'page' : undefined}
                      className={`px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                        isActive(link.href)
                          ? 'text-text bg-surface-hover'
                          : 'text-text-muted hover:bg-surface-hover hover:text-text'
                      }`}
                    >
                      {link.label}
                    </Link>
                  )
                ))}
              </div>
            </div>
          </div>

          <div className="hidden lg:flex items-center gap-4">
            <SearchDropdown />
            <ThemeToggle />
          </div>

          <div className="lg:hidden flex items-center gap-2">
            <ThemeToggle />
            <button
              ref={menuButtonRef}
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="text-text-muted hover:text-text p-2 rounded-md transition-colors"
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? (
                <X className="h-6 w-6" />
              ) : (
                <Menu className="h-6 w-6" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile menu, capped under the bar and scrollable: the nav is sticky, so content past
          the viewport would be unreachable. */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-border bg-background-secondary max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain">
          <div className="px-4 py-4 space-y-4">
            <div className="flex flex-col space-y-2">
              {links.map((link) => (
                link.children ? (
                  <div key={link.href} className="space-y-1">
                    <button
                      onClick={() => setMobilePlayersExpanded(!mobilePlayersExpanded)}
                      aria-expanded={mobilePlayersExpanded}
                      className="w-full flex items-center justify-between text-text-muted px-3 py-2 text-base font-medium hover:bg-surface-hover rounded-md transition-colors"
                    >
                      {link.label}
                      <ChevronDown className={`h-4 w-4 transition-transform ${mobilePlayersExpanded ? 'rotate-180' : ''}`} />
                    </button>
                    {mobilePlayersExpanded && (
                      <div className="flex flex-col space-y-1 pl-4">
                        {link.children.map((child) => (
                          <Link
                            key={child.href}
                            href={child.href}
                            onClick={() => setMobileMenuOpen(false)}
                            className={`px-3 py-2 rounded-md text-sm transition-colors ${
                              isActive(child.href)
                                ? 'text-primary bg-surface-hover'
                                : 'text-text-muted hover:bg-surface-hover hover:text-text'
                            }`}
                          >
                            {child.label}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`px-3 py-2 rounded-md text-base font-medium transition-colors ${
                      isActive(link.href)
                        ? 'text-text bg-surface-hover'
                        : 'text-text-muted hover:bg-surface-hover hover:text-text'
                    }`}
                  >
                    {link.label}
                  </Link>
                )
              ))}
            </div>
            <form action="/search" method="GET" className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Search className="h-4 w-4 text-text-placeholder" />
              </div>
              <input
                type="text"
                name="q"
                aria-label="Search players or maps"
                className="block w-full pl-10 pr-3 py-2 border border-border rounded-md leading-5 bg-surface text-text placeholder-text-placeholder focus:outline-none focus:bg-background-secondary focus:border-border-focus focus:ring-1 focus:ring-border-focus sm:text-sm transition-colors"
                placeholder="Search players or maps..."
              />
            </form>
          </div>
        </div>
      )}
    </nav>
  );
}
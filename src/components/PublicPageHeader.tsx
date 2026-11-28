'use client';

import React from 'react';
import Link from 'next/link';
import { motion } from 'motion/react';
import { PebbleBrandLogo } from './PebbleBrand';
import { M3_SPRINGS } from '@/lib/m3-motion';

interface PublicPageHeaderProps {
  currentPath: '/privacy' | '/terms' | '/account/delete';
}

const LEGAL_NAV_ITEMS: Array<{
  href: '/privacy' | '/terms' | '/account/delete';
  label: string;
}> = [
  { href: '/privacy', label: 'Privacy Policy' },
  { href: '/terms', label: 'Terms of Service' },
  { href: '/account/delete', label: 'Delete Account' },
];

export function PublicPageHeader({ currentPath }: PublicPageHeaderProps) {
  const env = (import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env;
  const appName = (typeof env?.VITE_APP_NAME === 'string' && env.VITE_APP_NAME) || 'Pebble AI Studio';
  const devName = typeof env?.VITE_DEVELOPER_NAME === 'string' ? env.VITE_DEVELOPER_NAME : undefined;
  const contactEmail = typeof env?.VITE_CONTACT_EMAIL === 'string' ? env.VITE_CONTACT_EMAIL : undefined;

  const isProd = Boolean(env?.PROD);
  const isMissingConfig =
    isProd && (!env?.VITE_APP_NAME || !devName || !contactEmail);

  return (
    <header className="w-full shrink-0">
      {/* Required Red Owner Warning Banner if env vars are unset in production */}
      {isMissingConfig && (
        <div
          role="alert"
          className="w-full bg-[#A84436] text-[#FFFFFF] px-4 py-2.5 text-center text-[13px] font-bold tracking-wide"
        >
          Owner: set VITE_APP_NAME, VITE_DEVELOPER_NAME, and VITE_CONTACT_EMAIL before publishing
        </div>
      )}

      {/* Slim Sticky M3 Expressive Top App Bar */}
      <div className="h-[64px] bg-[#FFF2E9]/95 backdrop-blur-md border-b border-[#EBD6C8] sticky top-0 z-40 px-4 sm:px-8 flex items-center justify-between safe-top">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-[#30251F] hover:opacity-90 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DF6842] rounded-[14px] p-1 -ml-1"
        >
          <PebbleBrandLogo size={30} />
          <span className="font-heading font-extrabold text-[17px] tracking-[-0.02em]">
            {appName}
          </span>
        </Link>

        <Link
          href="/"
          className="m3-morph-pill min-h-[44px] px-5 py-2 bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-sm inline-flex items-center gap-1.5 shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DF6842]"
        >
          Open the app
        </Link>
      </div>

      {/* Subheader Navigation with M3 Expressive Sliding Pill Indicator */}
      <nav
        aria-label="Legal and account navigation"
        className="bg-[#FFF8F3] border-b border-[#EBD6C8] px-4 sm:px-8 py-2.5 overflow-x-auto"
      >
        <div className="max-w-4xl mx-auto inline-flex items-center gap-1.5 p-1 rounded-[22px] bg-[#F5E6DC] border border-[#EBD6C8]">
          {LEGAL_NAV_ITEMS.map((item) => {
            const active = currentPath === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`relative min-h-[44px] px-4 py-2 text-[13px] font-semibold whitespace-nowrap inline-flex items-center transition-[border-radius,color] duration-200 ${
                  active
                    ? 'rounded-full text-[#30251F]'
                    : 'rounded-[14px] text-[#6B5449] hover:text-[#30251F] hover:bg-[#FFF8F3]/70'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="public-legal-active-tab"
                    transition={M3_SPRINGS.expressiveFastSpatial}
                    className="absolute inset-0 rounded-full bg-[#FFE1D0] border border-[#DF6842]/35 shadow-2xs"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </header>
  );
}

export function PublicPageFooter() {
  const env = (import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env;
  const appName = (typeof env?.VITE_APP_NAME === 'string' && env.VITE_APP_NAME) || 'Pebble AI Studio';
  const devName = (typeof env?.VITE_DEVELOPER_NAME === 'string' && env.VITE_DEVELOPER_NAME) || 'Pebble Studio';

  return (
    <footer className="w-full bg-[#FFF2E9] border-t border-[#EBD6C8] px-4 sm:px-8 py-8 mt-16 text-[13px] text-[#7A6459]">
      <div className="max-w-4xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <PebbleBrandLogo size={24} />
          <span className="font-medium text-[#5C493F]">
            {appName} &copy; {new Date().getFullYear()} {devName}.
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-5">
          <Link href="/privacy" className="min-h-[44px] inline-flex items-center hover:text-[#30251F] transition-colors">
            Privacy
          </Link>
          <Link href="/terms" className="min-h-[44px] inline-flex items-center hover:text-[#30251F] transition-colors">
            Terms
          </Link>
          <Link href="/account/delete" className="min-h-[44px] inline-flex items-center hover:text-[#30251F] transition-colors">
            Delete Account
          </Link>
          <Link
            href="/"
            className="min-h-[44px] inline-flex items-center text-[#783D28] font-semibold hover:underline transition-colors"
          >
            Open the app
          </Link>
        </div>
      </div>
    </footer>
  );
}

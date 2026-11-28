/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { PebbleClientEntry } from '@/components/PebbleClientEntry';
import {
  PrivacyPolicyPage,
  TermsOfServicePage,
  AccountDeletePage,
} from '@/components/PublicLegalPages';

function getCurrentPath(): string {
  if (typeof window === 'undefined') return '/';
  const normalized = window.location.pathname.replace(/\/+$/, '');
  return normalized || '/';
}

export default function App() {
  const [pathname, setPathname] = useState<string>(getCurrentPath);

  useEffect(() => {
    const handlePopState = () => setPathname(getCurrentPath());
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  if (pathname === '/privacy') {
    return <PrivacyPolicyPage />;
  }
  if (pathname === '/terms') {
    return <TermsOfServicePage />;
  }
  if (pathname === '/account/delete') {
    return <AccountDeletePage />;
  }

  return <PebbleClientEntry />;
}

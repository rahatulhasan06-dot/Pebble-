'use client';

import React, { useEffect, useState } from 'react';
import PebblePhaseOneApp from '@/components/PebbleWorkspaceApp';
import { AppShellSkeleton } from '@/components/skeletons/AppShellSkeleton';
import { AiConsentProvider } from '@/components/AiConsentProvider';

export function PebbleClientEntry() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <AppShellSkeleton />;
  }

  return (
    <AiConsentProvider>
      <PebblePhaseOneApp />
    </AiConsentProvider>
  );
}

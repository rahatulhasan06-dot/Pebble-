'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Download, Smartphone, X, Share } from 'lucide-react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import { M3RippleButton } from '@/components/m3/M3ExpressivePrimitives';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone ===
        true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIOSDevice);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener(
        'beforeinstallprompt',
        handleBeforeInstallPrompt
      );
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <M3RippleButton
        type="button"
        tone="warm"
        onClick={() => void install()}
        className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between text-[14px] font-semibold bg-[#FFF2E9] text-[#783D28] border border-[#EBD6C8] hover:bg-[#FFE1D0]"
      >
        <div className="flex items-center gap-3">
          <Download className="w-4 h-4 text-[#DF6842]" />
          <span>Install Pebble App</span>
        </div>
        <span className="text-[11px] font-mono uppercase tracking-wider font-bold text-[#783D28]">
          PWA
        </span>
      </M3RippleButton>
    );
  }

  if (isIOS) {
    return (
      <>
        <M3RippleButton
          type="button"
          tone="warm"
          onClick={() => setShowIOSGuide(true)}
          className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between text-[14px] font-semibold bg-[#FFF2E9] text-[#783D28] border border-[#EBD6C8] hover:bg-[#FFE1D0]"
        >
          <div className="flex items-center gap-3">
            <Smartphone className="w-4 h-4 text-[#DF6842]" />
            <span>Install on iOS</span>
          </div>
          <span className="text-[11px] font-mono uppercase tracking-wider font-bold text-[#783D28]">
            App
          </span>
        </M3RippleButton>

        <AnimatePresence>
          {showIOSGuide && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-[#30251F]/45 backdrop-blur-[3px] p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ios-install-title"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 14 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                transition={M3_SPRINGS.expressiveDefaultSpatial}
                className="w-full max-w-sm rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] p-6 shadow-[0_24px_64px_rgba(48,37,31,0.22)] space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3
                    id="ios-install-title"
                    className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]"
                  >
                    Install Pebble on iPhone / iPad
                  </h3>
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={() => setShowIOSGuide(false)}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#7A6459] hover:bg-[#FCECE1]"
                    ariaLabel="Close install guide"
                  >
                    <X className="w-4 h-4" />
                  </M3RippleButton>
                </div>
                <ol className="space-y-2.5 text-[14px] text-[#5C493F] list-decimal list-inside">
                  <li className="flex items-center gap-2">
                    <span>
                      1. Tap the <strong>Share</strong> button
                    </span>
                    <Share className="w-4 h-4 text-[#DF6842] inline shrink-0" />
                    <span>in Safari.</span>
                  </li>
                  <li>
                    2. Scroll down and tap <strong>Add to Home Screen</strong>.
                  </li>
                  <li>
                    3. Tap <strong>Add</strong> to launch Pebble in full-screen
                    standalone mode.
                  </li>
                </ol>
                <M3RippleButton
                  type="button"
                  tone="dark"
                  onClick={() => setShowIOSGuide(false)}
                  className="w-full min-h-[44px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[14px] shadow-xs"
                >
                  Got it
                </M3RippleButton>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </>
    );
  }

  return null;
}

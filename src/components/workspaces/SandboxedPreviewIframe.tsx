'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Skeleton,
  SkeletonRegion,
} from '@/components/skeletons/SkeletonPrimitives';

export const LIVE_PREVIEW_IFRAME_SANDBOX_POLICY = 'allow-scripts';

export const LIVE_PREVIEW_STRICT_CSP_META =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src data: blob:; font-src https://fonts.gstatic.com data:; object-src 'none'; form-action 'none';">`;

/**
 * Ensures any HTML rendered inside an `about:srcdoc` preview iframe carries an explicit
 * `<meta http-equiv="Content-Security-Policy">` enforcing `connect-src 'none'` and `img-src data: blob:`,
 * preventing untrusted preview scripts from probing localhost ports (11434/1234), cloud endpoints,
 * or exfiltrating data via external image beacons.
 */
export function injectStrictPreviewCspMeta(rawHtml: string): string {
  const html = rawHtml || '';
  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head(\s[^>]*)?>/i, (match) => `${match}\n${LIVE_PREVIEW_STRICT_CSP_META}`);
  }
  if (/<html[\s>]/i.test(html)) {
    return html.replace(/<html(\s[^>]*)?>/i, (match) => `${match}<head>${LIVE_PREVIEW_STRICT_CSP_META}</head>`);
  }
  return `<!DOCTYPE html><html><head>${LIVE_PREVIEW_STRICT_CSP_META}</head><body>${html}</body></html>`;
}

/**
 * Shared imperative factory that creates a sandboxed preview HTMLIFrameElement.
 * Enforces:
 * - Inline CSP `<meta>` & `/preview` route CSP: `default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src data: blob:; font-src https://fonts.gstatic.com data:`
 * - Sandbox: `allow-scripts` (WITHOUT `allow-same-origin`) to prevent access to parent localStorage, cookies, or IndexedDB.
 */
export function createSandboxedPreviewIframeElement(
  srcDocHtml?: string,
  title = 'Sandboxed Live Website Preview'
): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', LIVE_PREVIEW_IFRAME_SANDBOX_POLICY);
  iframe.setAttribute('data-pebble-preview', 'true');
  iframe.setAttribute('data-pebble-factory', 'SandboxedPreviewIframe');
  iframe.title = title;
  if (srcDocHtml !== undefined) {
    iframe.srcdoc = injectStrictPreviewCspMeta(srcDocHtml);
  } else {
    iframe.src = '/preview';
  }
  iframe.className = 'w-full h-full border-0 bg-[#FFFFFF]';
  return iframe;
}

export function SandboxedPreviewIframe({
  srcDocHtml,
  previewKey,
  title = 'Sandboxed Live Website Preview',
}: {
  srcDocHtml: string;
  previewKey?: number;
  title?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(true);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.innerHTML = '';
    setIsPreviewLoading(true);

    const channel = `pv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const htmlWithCsp = injectStrictPreviewCspMeta(srcDocHtml);
    const iframeEl = createSandboxedPreviewIframeElement(undefined, title);
    iframeEl.src = `/preview?channel=${encodeURIComponent(channel)}`;
    iframeRef.current = iframeEl;

    let delivered = false;
    const sendHtml = () => {
      if (delivered || !iframeEl.contentWindow) return;
      delivered = true;
      iframeEl.contentWindow.postMessage(
        { type: 'PEBBLE_PREVIEW_RENDER', channel, html: htmlWithCsp },
        '*'
      );
      setIsPreviewLoading(false);
    };

    const onMessage = (event: MessageEvent) => {
      if (
        event.data &&
        event.data.type === 'PEBBLE_PREVIEW_READY' &&
        event.data.channel === channel
      ) {
        sendHtml();
      }
    };

    window.addEventListener('message', onMessage);
    iframeEl.onload = () => {
      // Fallback delivery if onload fires after or without ready handshake
      setTimeout(sendHtml, 40);
    };

    container.appendChild(iframeEl);

    // 5-second safety timeout so skeleton overlay never hangs
    const safetyTimer = setTimeout(() => {
      setIsPreviewLoading(false);
    }, 5000);

    return () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(safetyTimer);
      container.innerHTML = '';
      iframeRef.current = null;
    };
  }, [srcDocHtml, previewKey, title]);

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full" />
      {isPreviewLoading && (
        <SkeletonRegion
          label="live code preview"
          className="absolute inset-0 bg-[#FFF8F3] p-4 flex flex-col gap-3 pointer-events-none"
        >
          <Skeleton w="w-40" h="h-5" radius={8} />
          <Skeleton w="w-full" h="flex-1" radius={16} />
        </SkeletonRegion>
      )}
    </div>
  );
}

'use client';

import React from 'react';
import {
  Skeleton,
  SkeletonCircle,
  SkeletonRegion,
} from './SkeletonPrimitives';

const THREAD_ROW_WIDTHS = ['w-[78%]', 'w-[64%]', 'w-[84%]', 'w-[58%]'];

/**
 * Skeleton rows for the sidebar thread list when cloud sync or IndexedDB is actively loading.
 */
export function SidebarThreadRowsSkeleton() {
  return (
    <SkeletonRegion label="conversation threads" className="space-y-1.5 py-1">
      {THREAD_ROW_WIDTHS.map((wClass, idx) => (
        <div
          key={idx}
          className="h-[38px] rounded-[16px] px-3 flex items-center justify-between gap-2 bg-[#FFF8F3]/75"
        >
          <Skeleton w={wClass} h="h-3.5" radius="rounded-full" />
          <Skeleton w="w-6" h="h-3.5" radius="rounded-full" />
        </div>
      ))}
    </SkeletonRegion>
  );
}

/**
 * Full-viewport AppShellSkeleton aligned with Material 3 Expressive geometry:
 * - Warm #FFF2E9 desktop navigation drawer with pill nav indicators & 24px footer card
 * - 28px starter surface and 28px bottom composer dock for zero radius jump on hydrate
 */
export function AppShellSkeleton() {
  return (
    <SkeletonRegion
      label="Pebble Studio workspace"
      className="h-screen w-screen overflow-hidden flex bg-[#FFF8F3] text-[#30251F]"
    >
      <div className="h-full w-full flex overflow-hidden">
        {/* Desktop 280px M3 Tonal Navigation Drawer */}
        <aside className="hidden lg:flex w-[280px] shrink-0 h-full bg-[#FFF2E9] border-r border-[#EBD6C8] flex-col justify-between p-4">
          <div className="space-y-5">
            {/* Logo block + Extended FAB New Chat button */}
            <div className="space-y-3.5">
              <div className="flex items-center gap-2.5 px-1">
                <Skeleton w="w-9" h="h-9" radius="rounded-[14px]" />
                <div className="space-y-1.5">
                  <Skeleton w="w-20" h="h-4" radius="rounded-full" />
                  <Skeleton w="w-16" h="h-2.5" radius="rounded-full" />
                </div>
              </div>
              <Skeleton
                w="w-full"
                h="h-[46px]"
                radius="rounded-full"
                tone="warm"
              />
            </div>

            {/* 3 Primary M3 Pill Navigation Rows */}
            <div className="space-y-1.5">
              <Skeleton
                w="w-full"
                h="h-[44px]"
                radius="rounded-full"
                tone="warm"
              />
              <Skeleton w="w-full" h="h-[44px]" radius="rounded-full" />
              <Skeleton w="w-full" h="h-[44px]" radius="rounded-full" />
            </div>

            {/* 4 Thread Rows */}
            <div className="pt-3 border-t border-[#EBD6C8] space-y-2">
              <div className="flex items-center justify-between px-2">
                <Skeleton w="w-32" h="h-3" radius="rounded-full" />
                <Skeleton w="w-5" h="h-3" radius="rounded-full" />
              </div>
              <div className="space-y-1.5">
                {THREAD_ROW_WIDTHS.map((wClass, idx) => (
                  <div
                    key={idx}
                    className="h-[38px] rounded-[16px] px-2.5 flex items-center justify-between gap-2"
                  >
                    <Skeleton w={wClass} h="h-3.5" radius="rounded-full" />
                    <Skeleton w="w-8" h="h-3.5" radius="rounded-full" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Sidebar Footer Skeleton (Warm Apricot Tonal Card) */}
          <div className="p-3.5 rounded-[24px] bg-[#FCECE1] border border-[#EBD6C8] space-y-3">
            <div className="flex items-center gap-2.5">
              <Skeleton w="w-8" h="h-8" radius="rounded-[12px]" tone="warm" />
              <div className="flex-1 min-w-0 space-y-1.5">
                <Skeleton w="w-24" h="h-3.5" radius="rounded-full" tone="warm" />
                <Skeleton w="w-40" h="h-2.5" radius="rounded-full" tone="warm" />
              </div>
            </div>
            <Skeleton
              w="w-full"
              h="h-[40px]"
              radius="rounded-full"
              tone="warm"
            />
          </div>
        </aside>

        {/* Main Viewport Area: Header + Chat Stream + Composer */}
        <div className="flex-1 flex flex-col min-w-0 h-full bg-[#FFF8F3]">
          {/* M3 Expressive Top Header Bar */}
          <header className="px-4 sm:px-6 py-3 bg-[#FFF8F3] border-b border-[#EBD6C8] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5">
              <Skeleton w="w-11" h="h-11" radius="rounded-full" />
              <Skeleton w="w-44 sm:w-56" h="h-11" radius="rounded-full" />
            </div>

            <div className="flex items-center gap-2">
              <div className="hidden sm:flex items-center -space-x-1.5 mr-1">
                <SkeletonCircle size="w-7 h-7" />
                <SkeletonCircle size="w-7 h-7" tone="warm" />
                <SkeletonCircle size="w-7 h-7" />
              </div>
              <Skeleton w="w-28" h="h-11" radius="rounded-full" />
            </div>
          </header>

          {/* Center Chat Area */}
          <div className="flex-1 overflow-hidden px-4 sm:px-6 py-6">
            <div className="max-w-3xl mx-auto space-y-5">
              {/* Starter Card Skeleton matching 28px M3 radius */}
              <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-2 flex-1">
                    <Skeleton w="w-56" h="h-5" radius="rounded-full" />
                    <Skeleton w="w-4/5" h="h-3.5" radius="rounded-full" />
                  </div>
                  <Skeleton
                    w="w-28"
                    h="h-6"
                    radius="rounded-full"
                    tone="warm"
                  />
                </div>
                <div className="space-y-2.5 pt-1">
                  <Skeleton
                    w="w-full"
                    h="h-[52px]"
                    radius="rounded-[24px]"
                    tone="warm"
                  />
                  <Skeleton
                    w="w-full"
                    h="h-[52px]"
                    radius="rounded-[24px]"
                    tone="warm"
                  />
                  <Skeleton
                    w="w-full"
                    h="h-[52px]"
                    radius="rounded-[24px]"
                    tone="warm"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Composer Skeleton matching 28px M3 composer */}
          <div className="px-4 sm:px-6 pb-4 pt-2 bg-[#FFF8F3] shrink-0">
            <div className="max-w-3xl mx-auto">
              <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-2.5 flex items-center gap-2.5 h-[64px]">
                <Skeleton w="w-11" h="h-11" radius="rounded-full" />
                <Skeleton w="flex-1" h="h-6" radius="rounded-full" />
                <Skeleton
                  w="w-11"
                  h="h-11"
                  radius="rounded-full"
                  tone="warm"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

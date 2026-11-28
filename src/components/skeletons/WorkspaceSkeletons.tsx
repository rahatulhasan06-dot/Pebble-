'use client';

import React from 'react';
import {
  Skeleton,
  SkeletonCard,
  SkeletonText,
  SkeletonRegion,
} from './SkeletonPrimitives';

export function CodeChatIdeSkeleton() {
  return (
    <SkeletonRegion
      label="Code and Chat IDE workspace"
      className="flex-1 flex flex-col h-full bg-[#FFF8F3] overflow-hidden"
    >
      {/* Top IDE status strip */}
      <div className="px-4 sm:px-6 py-2.5 bg-[#FFF2E9] border-b border-[#EBD6C8] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <Skeleton w="w-36" h="h-5" radius="rounded-full" tone="warm" />
          <Skeleton w="w-24" h="h-5" radius="rounded-full" />
        </div>
        <Skeleton w="w-28" h="h-8" radius="rounded-full" />
      </div>

      {/* 3-pane IDE representation */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-hidden">
        {/* Left Chat pane (4 cols) */}
        <div className="lg:col-span-4 border-r border-[#EBD6C8] p-4 flex flex-col justify-between bg-[#FFF8F3]">
          <div className="space-y-4">
            <SkeletonCard h="min-h-[140px]" radius="rounded-[28px]" />
            <div className="rounded-[24px] bg-[#FFF2E9] border border-[#EBD6C8] p-4 space-y-2.5">
              <SkeletonText
                lines={3}
                tone="warm"
                widths={['w-[88%]', 'w-[74%]', 'w-[60%]']}
              />
            </div>
          </div>
          <Skeleton w="w-full" h="h-[56px]" radius="rounded-[24px]" />
        </div>

        {/* Center Dark Codebase Editor (5 cols) */}
        <div className="hidden lg:flex lg:col-span-5 bg-[#30251F] border-r border-[#4A3A31] p-4 flex-col gap-4">
          <div className="flex items-center justify-between border-b border-[#4A3A31] pb-3">
            <Skeleton w="w-32" h="h-4" radius="rounded-full" tone="dark" />
            <Skeleton w="w-20" h="h-6" radius="rounded-full" tone="dark" />
          </div>
          <div className="grid grid-cols-12 gap-3 flex-1">
            <div className="col-span-4 border-r border-[#4A3A31] pr-3 space-y-2.5">
              <Skeleton w="w-4/5" h="h-3.5" radius="rounded-full" tone="dark" />
              <Skeleton w="w-3/5" h="h-3.5" radius="rounded-full" tone="dark" />
              <Skeleton w="w-5/6" h="h-3.5" radius="rounded-full" tone="dark" />
              <Skeleton w="w-2/3" h="h-3.5" radius="rounded-full" tone="dark" />
              <Skeleton w="w-3/4" h="h-3.5" radius="rounded-full" tone="dark" />
            </div>
            <div className="col-span-8 space-y-2.5">
              <SkeletonText
                lines={6}
                tone="dark"
                widths={[
                  'w-[85%]',
                  'w-[65%]',
                  'w-[90%]',
                  'w-[55%]',
                  'w-[78%]',
                  'w-[48%]',
                ]}
              />
            </div>
          </div>
        </div>

        {/* Right Preview Pane (3 cols) */}
        <div className="hidden lg:flex lg:col-span-3 p-4 bg-[#FFF8F3] flex-col gap-3">
          <Skeleton w="w-32" h="h-4" radius="rounded-full" />
          <div className="flex-1 rounded-[24px] bg-[#FFFFFF] border border-[#EBD6C8] p-4 space-y-3">
            <Skeleton w="w-1/2" h="h-5" radius="rounded-full" />
            <Skeleton w="w-full" h="h-32" radius="rounded-[18px]" />
            <SkeletonText lines={3} />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function ImageGenSkeleton() {
  return (
    <SkeletonRegion
      label="Image Generation workspace"
      className="flex-1 overflow-y-auto bg-[#FFF8F3] p-4 sm:p-6"
    >
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Skeleton w="w-32" h="h-10" radius="rounded-full" tone="warm" />
            <Skeleton w="w-40" h="h-10" radius="rounded-full" />
          </div>
          <Skeleton w="w-24" h="h-7" radius="rounded-full" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
            <Skeleton w="w-48" h="h-5" radius="rounded-full" />
            <Skeleton w="w-full" h="h-28" radius="rounded-[18px]" />
            <div className="grid grid-cols-2 gap-3">
              <Skeleton w="w-full" h="h-10" radius="rounded-full" />
              <Skeleton w="w-full" h="h-10" radius="rounded-full" />
            </div>
            <Skeleton
              w="w-full"
              h="h-11"
              radius="rounded-full"
              tone="warm"
            />
          </div>
          <div className="lg:col-span-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
            <Skeleton w="w-56" h="h-5" radius="rounded-full" />
            <div className="w-full aspect-square max-h-[380px] rounded-[22px] pebble-skeleton" />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function VideoGenSkeleton() {
  return (
    <SkeletonRegion
      label="Video Generation workspace"
      className="flex-1 overflow-y-auto bg-[#FFF8F3] p-4 sm:p-6"
    >
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
            <Skeleton w="w-48" h="h-5" radius="rounded-full" />
            <div className="grid grid-cols-2 gap-2">
              <Skeleton w="w-full" h="h-10" radius="rounded-full" tone="warm" />
              <Skeleton w="w-full" h="h-10" radius="rounded-full" />
            </div>
            <Skeleton w="w-full" h="h-24" radius="rounded-[18px]" />
            <Skeleton
              w="w-full"
              h="h-11"
              radius="rounded-full"
              tone="warm"
            />
          </div>
        </div>
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <Skeleton w="w-56" h="h-5" radius="rounded-full" />
              <Skeleton w="w-20" h="h-6" radius="rounded-full" tone="warm" />
            </div>
            <div className="w-full aspect-video rounded-[22px] pebble-skeleton" />
            <SkeletonText lines={2} />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function VoiceGenSkeleton() {
  return (
    <SkeletonRegion
      label="Voice Generation workspace"
      className="flex-1 overflow-y-auto bg-[#FFF8F3] p-4 sm:p-6"
    >
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
          <Skeleton w="w-48" h="h-5" radius="rounded-full" />
          <Skeleton w="w-full" h="h-44" radius="rounded-[18px]" />
          <div className="grid grid-cols-2 gap-3">
            <Skeleton w="w-full" h="h-10" radius="rounded-full" />
            <Skeleton w="w-full" h="h-10" radius="rounded-full" />
          </div>
          <Skeleton w="w-full" h="h-11" radius="rounded-full" tone="warm" />
        </div>
        <div className="lg:col-span-6 space-y-5">
          <div className="rounded-[28px] bg-[#FFF2E9] border border-[#EBD6C8] p-6 space-y-4">
            <Skeleton w="w-52" h="h-5" radius="rounded-full" tone="warm" />
            <div className="h-20 rounded-[18px] bg-[#FFFFFF] border border-[#EBD6C8] px-4 py-3 flex items-end justify-between gap-1.5">
              {Array.from({ length: 24 }).map((_, i) => (
                <Skeleton
                  key={i}
                  w="w-2"
                  h={i % 3 === 0 ? 'h-12' : i % 2 === 0 ? 'h-8' : 'h-5'}
                  radius="rounded-full"
                  tone="warm"
                />
              ))}
            </div>
            <Skeleton w="w-full" h="h-10" radius="rounded-full" tone="warm" />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function DataAnalystSkeleton() {
  return (
    <SkeletonRegion
      label="Data Analysts workspace"
      className="flex-1 overflow-y-auto bg-[#FFF8F3] p-4 sm:p-6 space-y-5"
    >
      <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <Skeleton w="w-40" h="h-5" radius="rounded-full" tone="warm" />
          <Skeleton w="w-72" h="h-6" radius="rounded-full" />
        </div>
        <Skeleton w="w-48" h="h-11" radius="rounded-full" />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 space-y-2.5"
          >
            <Skeleton w="w-24" h="h-3.5" radius="rounded-full" />
            <Skeleton w="w-32" h="h-7" radius="rounded-full" tone="warm" />
            <Skeleton w="w-20" h="h-3" radius="rounded-full" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
          <Skeleton w="w-48" h="h-5" radius="rounded-full" />
          <Skeleton w="w-full" h="h-56" radius="rounded-[20px]" />
        </div>
        <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
          <Skeleton w="w-48" h="h-5" radius="rounded-full" />
          <Skeleton w="w-full" h="h-56" radius="rounded-[20px]" />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function DocumentsStudioSkeleton() {
  return (
    <SkeletonRegion
      label="Documents Studio workspace"
      className="flex-1 overflow-y-auto bg-[#FFF8F3] p-4 sm:p-6"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-3 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 space-y-3">
          <Skeleton w="w-36" h="h-4" radius="rounded-full" />
          <Skeleton w="w-full" h="h-10" radius="rounded-full" tone="warm" />
          <Skeleton w="w-full" h="h-10" radius="rounded-full" />
          <Skeleton w="w-full" h="h-10" radius="rounded-full" />
          <div className="pt-3 border-t border-[#EBD6C8] space-y-2">
            <SkeletonText lines={4} />
          </div>
        </div>
        <div className="lg:col-span-6 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#EBD6C8] pb-3">
            <Skeleton w="w-56" h="h-6" radius="rounded-full" />
            <Skeleton w="w-36" h="h-9" radius="rounded-full" />
          </div>
          <Skeleton w="w-full" h="h-[360px]" radius="rounded-[18px]" />
        </div>
        <div className="lg:col-span-3 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 space-y-3">
          <Skeleton w="w-40" h="h-5" radius="rounded-full" />
          <Skeleton w="w-full" h="h-24" radius="rounded-[16px]" />
          <Skeleton w="w-full" h="h-10" radius="rounded-full" tone="warm" />
          <SkeletonText lines={4} />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function PromptEngineerSkeleton() {
  return (
    <SkeletonRegion
      label="Prompt Engineer workspace"
      className="flex-1 overflow-y-auto bg-[#FFF8F3] p-4 sm:p-6"
    >
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
          <Skeleton w="w-48" h="h-5" radius="rounded-full" />
          <Skeleton w="w-full" h="h-36" radius="rounded-[18px]" />
          <Skeleton w="w-full" h="h-11" radius="rounded-full" tone="warm" />
        </div>
        <div className="lg:col-span-6 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
          <Skeleton w="w-52" h="h-5" radius="rounded-full" />
          <Skeleton w="w-full" h="h-48" radius="rounded-[18px]" />
          <SkeletonText lines={3} />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function StrategicWorkspaceSkeleton() {
  return (
    <SkeletonRegion
      label="specialized strategic workspace"
      className="flex-1 overflow-y-auto bg-[#FFF8F3] p-4 sm:p-6"
    >
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
          <Skeleton w="w-48" h="h-5" radius="rounded-full" />
          <Skeleton w="w-full" h="h-32" radius="rounded-[18px]" />
          <Skeleton w="w-full" h="h-11" radius="rounded-full" tone="warm" />
        </div>
        <div className="lg:col-span-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4">
          <Skeleton w="w-56" h="h-5" radius="rounded-full" />
          <Skeleton w="w-full" h="h-64" radius="rounded-[18px]" />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function PlaygroundDirectorySkeleton() {
  return (
    <SkeletonRegion
      label="Playground directory of 11 workspaces"
      className="flex-1 overflow-y-auto bg-[#FFF8F3] px-4 sm:px-8 py-6 sm:py-8"
    >
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-2 border-b border-[#EBD6C8]">
          <div className="space-y-2">
            <Skeleton w="w-44" h="h-5" radius="rounded-full" tone="warm" />
            <Skeleton w="w-64" h="h-8" radius="rounded-full" />
            <Skeleton w="w-96 max-w-full" h="h-4" radius="rounded-full" />
          </div>
          <Skeleton w="w-full md:w-72" h="h-[44px]" radius="rounded-full" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {Array.from({ length: 11 }).map((_, idx) => (
            <SkeletonCard key={idx} h="min-h-[195px]" radius="rounded-[28px]" />
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function ModelsManagerSkeleton() {
  return (
    <SkeletonRegion
      label="API Keys and Models manager"
      className="flex-1 overflow-y-auto bg-[#FFF8F3] px-4 sm:px-8 py-6 sm:py-8"
    >
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#EBD6C8]">
          <div className="space-y-2">
            <Skeleton w="w-48" h="h-5" radius="rounded-full" tone="warm" />
            <Skeleton w="w-72" h="h-8" radius="rounded-full" />
          </div>
          <div className="flex items-center gap-2.5">
            <Skeleton w="w-36" h="h-[44px]" radius="rounded-full" />
            <Skeleton w="w-36" h="h-[44px]" radius="rounded-full" />
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-5">
            <Skeleton w="w-48" h="h-6" radius="rounded-full" />
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton
                  key={i}
                  w="w-28"
                  h="h-10"
                  radius="rounded-full"
                  tone={i === 0 ? 'warm' : 'default'}
                />
              ))}
            </div>
            <Skeleton w="w-full" h="h-11" radius="rounded-[16px]" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Skeleton w="w-full" h="h-11" radius="rounded-[16px]" />
              <Skeleton w="w-full" h="h-11" radius="rounded-[16px]" />
            </div>
            <Skeleton w="w-full" h="h-11" radius="rounded-full" tone="warm" />
          </div>
          <div className="lg:col-span-5 space-y-4">
            <SkeletonCard h="min-h-[160px]" radius="rounded-[28px]" />
            <SkeletonCard h="min-h-[160px]" radius="rounded-[28px]" />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function ModalDialogSkeleton({ label = 'dialog' }: { label?: string }) {
  return (
    <div className="fixed inset-0 z-50 bg-[#30251F]/45 backdrop-blur-[2px] flex items-center justify-center p-4">
      <SkeletonRegion
        label={label}
        className="w-full max-w-2xl rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-[#EBD6C8] pb-3">
          <Skeleton w="w-56" h="h-6" radius="rounded-full" />
          <Skeleton w="w-10" h="h-10" radius="rounded-full" />
        </div>
        <Skeleton w="w-full" h="h-24" radius="rounded-[18px]" tone="warm" />
        <SkeletonText lines={4} />
      </SkeletonRegion>
    </div>
  );
}

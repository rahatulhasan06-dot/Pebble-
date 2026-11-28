'use client';

import React from 'react';

export type SkeletonTone = 'default' | 'warm' | 'dark';

function getToneClass(tone: SkeletonTone): string {
  if (tone === 'warm') return 'pebble-skeleton-warm';
  if (tone === 'dark') return 'pebble-skeleton-dark';
  return 'pebble-skeleton';
}

export interface SkeletonProps {
  w?: string;
  h?: string;
  radius?: string | number;
  tone?: SkeletonTone;
  className?: string;
  style?: React.CSSProperties;
}

function resolveRadiusClass(radius: string | number): string {
  if (typeof radius === 'number') {
    return `rounded-[${radius}px]`;
  }
  if (radius === 'pill' || radius === 'round') {
    return 'rounded-full';
  }
  return radius;
}

/**
 * Deterministic Warm Apricot Skeleton block primitive.
 * Marked aria-hidden="true" so screen readers only announce the enclosing <SkeletonRegion label>.
 */
export function Skeleton({
  w = 'w-full',
  h = 'h-4',
  radius = 'rounded-full',
  tone = 'default',
  className = '',
  style,
}: SkeletonProps) {
  const rClass = resolveRadiusClass(radius);
  return (
    <div
      aria-hidden="true"
      style={style}
      className={`${getToneClass(tone)} ${w} ${h} ${rClass} shrink-0 ${className}`.trim()}
    />
  );
}

const DETERMINISTIC_LINE_WIDTHS = [
  'w-[92%]',
  'w-[78%]',
  'w-[64%]',
  'w-[85%]',
  'w-[70%]',
  'w-[56%]',
];

export interface SkeletonTextProps {
  lines?: number;
  lineHeight?: string;
  gap?: string;
  tone?: SkeletonTone;
  widths?: string[];
  className?: string;
}

/**
 * Multi-line text skeleton with deterministic staggered widths (never Math.random).
 */
export function SkeletonText({
  lines = 3,
  lineHeight = 'h-3.5',
  gap = 'space-y-2.5',
  tone = 'default',
  widths,
  className = '',
}: SkeletonTextProps) {
  const count = Math.max(1, lines);
  return (
    <div aria-hidden="true" className={`${gap} w-full ${className}`.trim()}>
      {Array.from({ length: count }).map((_, idx) => {
        const wClass =
          widths?.[idx] ||
          DETERMINISTIC_LINE_WIDTHS[idx % DETERMINISTIC_LINE_WIDTHS.length];
        return (
          <Skeleton
            key={idx}
            w={wClass}
            h={lineHeight}
            radius="rounded-full"
            tone={tone}
          />
        );
      })}
    </div>
  );
}

export interface SkeletonCircleProps {
  size?: string;
  tone?: SkeletonTone;
  className?: string;
}

/**
 * Round avatar / icon circle placeholder.
 */
export function SkeletonCircle({
  size = 'w-8 h-8',
  tone = 'default',
  className = '',
}: SkeletonCircleProps) {
  return (
    <div
      aria-hidden="true"
      className={`${getToneClass(tone)} ${size} rounded-full shrink-0 ${className}`.trim()}
    />
  );
}

export interface SkeletonCardProps {
  h?: string;
  radius?: string;
  tone?: SkeletonTone;
  children?: React.ReactNode;
  className?: string;
}

/**
 * Card placeholder matching Pebble's 20px border radius and #F0DED2 border.
 */
export function SkeletonCard({
  h = 'min-h-[160px]',
  radius = 'rounded-[28px]',
  tone = 'default',
  children,
  className = '',
}: SkeletonCardProps) {
  const surfaceClass =
    tone === 'dark'
      ? 'bg-[#30251F] border-[#4A3A31]'
      : tone === 'warm'
      ? 'bg-[#FFF0E5] border-[#EBD6C8]'
      : 'bg-[#FFFFFF] border-[#EBD6C8]';

  return (
    <div
      aria-hidden="true"
      className={`${surfaceClass} ${h} ${radius} border p-5 flex flex-col justify-between ${className}`.trim()}
    >
      {children ?? (
        <>
          <div className="flex items-start justify-between gap-3">
            <Skeleton w="w-11" h="h-11" radius="rounded-[18px]" tone={tone} />
            <Skeleton w="w-14" h="h-5" radius="rounded-full" tone={tone} />
          </div>
          <div className="space-y-2.5 my-3">
            <Skeleton w="w-3/5" h="h-4" radius="rounded-full" tone={tone} />
            <SkeletonText lines={2} tone={tone} />
          </div>
          <div className="pt-3 border-t border-[#EBD6C8] flex items-center justify-between">
            <Skeleton w="w-24" h="h-3" radius="rounded-full" tone={tone} />
            <Skeleton w="w-16" h="h-3" radius="rounded-full" tone={tone} />
          </div>
        </>
      )}
    </div>
  );
}

export interface SkeletonRegionProps {
  label: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Accessible skeleton container:
 * Renders role="status" aria-busy="true" aria-live="polite" with a single visually hidden
 * "Loading <label>..." announcement while marking inner visual skeleton blocks aria-hidden="true".
 */
export function SkeletonRegion({
  label,
  className = '',
  children,
}: SkeletonRegionProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={`Loading ${label}`}
      className={className}
    >
      <span className="sr-only">Loading {label}...</span>
      <div aria-hidden="true" className="w-full h-full">
        {children}
      </div>
    </div>
  );
}

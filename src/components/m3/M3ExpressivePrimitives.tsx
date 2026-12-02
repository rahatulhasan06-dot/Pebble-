'use client';

import React, { useState, useCallback, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check } from 'lucide-react';
import {
  M3_SPRINGS,
  computeRippleGeometry,
} from '@/lib/m3-motion';

interface ActiveRipple {
  id: number;
  x: number;
  y: number;
  diameter: number;
}

/**
 * Interactive pointer-origin Material 3 ink ripple hook.
 * Respects prefers-reduced-motion automatically via CSS animation disablement
 * and keeps ripples strictly bounded inside overflow-hidden containers.
 */
export function useM3Ripple() {
  const [ripples, setRipples] = useState<ActiveRipple[]>([]);
  const nextIdRef = useRef(1);

  const triggerRipple = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const target = e.currentTarget;
    if (!target) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const rect = target.getBoundingClientRect();
    const geom = computeRippleGeometry(rect, e.clientX, e.clientY);
    const id = nextIdRef.current++;

    setRipples((prev) => [...prev.slice(-3), { id, ...geom }]);

    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 560);
  }, []);

  return { ripples, triggerRipple };
}

export function M3RippleLayer({
  ripples,
  tone = 'warm',
}: {
  ripples: ActiveRipple[];
  tone?: 'warm' | 'light' | 'dark';
}) {
  if (ripples.length === 0) return null;

  const colorClass =
    tone === 'light'
      ? 'bg-white/35'
      : tone === 'dark'
      ? 'bg-[#30251F]/16'
      : 'bg-[#DF6842]/24';

  return (
    <span
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      aria-hidden="true"
    >
      {ripples.map((r) => (
        <span
          key={r.id}
          className={`m3-ripple-wave ${colorClass}`}
          style={{
            left: `${r.x - r.diameter / 2}px`,
            top: `${r.y - r.diameter / 2}px`,
            width: `${r.diameter}px`,
            height: `${r.diameter}px`,
          }}
        />
      ))}
    </span>
  );
}

export interface M3SegmentedOption<T extends string> {
  id: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

/**
 * Material 3 Expressive Connected Button Group / Segmented Control.
 * Selected segment morphs to a full pill with a spring-gliding shared-element indicator
 * while unselected siblings preserve soft squircle corners.
 */
export function M3SegmentedGroup<T extends string>({
  options,
  value,
  onChange,
  layoutGroupId,
  ariaLabel,
  size = 'md',
  className = '',
}: {
  options: M3SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  layoutGroupId: string;
  ariaLabel: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const outerShellCls =
    size === 'sm'
      ? 'p-1 rounded-[16px]'
      : 'p-1.5 rounded-[18px]';
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center gap-1 bg-[#F5E6DC] border border-[#EBD6C8] ${outerShellCls} ${className}`}
    >
      {options.map((opt) => {
        const isActive = opt.id === value;
        return (
          <M3SegmentedItem
            key={opt.id}
            option={opt}
            isActive={isActive}
            layoutGroupId={layoutGroupId}
            size={size}
            onSelect={() => onChange(opt.id)}
          />
        );
      })}
    </div>
  );
}

function M3SegmentedItem<T extends string>({
  option,
  isActive,
  layoutGroupId,
  size,
  onSelect,
}: {
  option: M3SegmentedOption<T>;
  isActive: boolean;
  layoutGroupId: string;
  size: 'sm' | 'md';
  onSelect: () => void;
}) {
  const { ripples, triggerRipple } = useM3Ripple();
  const heightCls = size === 'sm' ? 'min-h-[38px] px-3 py-1.5 text-[12px]' : 'min-h-[44px] px-4 py-2 text-[13px]';

  // Concentric radius: outer 18px - 6px (p-1.5) = 12px; outer 16px - 4px (p-1) = 12px
  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      onPointerDown={triggerRipple}
      onClick={onSelect}
      className={`relative overflow-hidden inline-flex items-center justify-center gap-1.5 font-semibold cursor-pointer select-none rounded-[12px] transition-[border-radius,color] duration-200 ${heightCls} ${
        isActive
          ? 'text-[#30251F]'
          : 'text-[#6B5449] hover:text-[#30251F] hover:bg-[#FFF8F3]/70'
      }`}
    >
      {isActive && (
        <motion.span
          layoutId={layoutGroupId}
          transition={M3_SPRINGS.expressiveFastSpatial}
          className="absolute inset-0 rounded-[12px] bg-[#FFE1D0] border border-[#DF6842]/35 shadow-[0_1px_3px_rgba(48,37,31,0.08)]"
          aria-hidden="true"
        />
      )}
      <M3RippleLayer ripples={ripples} tone="warm" />
      <span className="relative z-10 inline-flex items-center gap-1.5 whitespace-nowrap">
        {option.icon}
        <span>{option.label}</span>
        {typeof option.count === 'number' && (
          <span className="font-mono text-[11px] opacity-75 tabular-nums">
            {option.count}
          </span>
        )}
      </span>
    </button>
  );
}

/**
 * Material 3 Expressive Wavy Linear Progress Indicator.
 * Animated sinusoidal apricot wave for streaming responses and async generation states.
 */
export function M3WavyProgress({
  label = 'Loading',
  className = '',
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-busy="true"
      className={`relative w-full h-3 overflow-hidden rounded-full bg-[#F5E4D8] ${className}`}
    >
      <div className="m3-wavy-track h-full flex items-center">
        <svg
          className="w-[200%] h-3 shrink-0"
          viewBox="0 0 240 12"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0 6 Q 10 1, 20 6 T 40 6 T 60 6 T 80 6 T 100 6 T 120 6 T 140 6 T 160 6 T 180 6 T 200 6 T 220 6 T 240 6"
            fill="none"
            stroke="#DF6842"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </div>
  );
}

/**
 * Material 3 Expressive Morphing Icon Container.
 * Uses organic rounded squircle resting geometry that morphs to a softer pill/clover contour on hover or active state.
 */
export function M3ExpressiveShapeBadge({
  children,
  isActive = false,
  className = '',
}: {
  children: React.ReactNode;
  isActive?: boolean;
  className?: string;
}) {
  return (
    <motion.div
      animate={{
        borderRadius: isActive ? 14 : 12,
        rotate: 0,
      }}
      whileHover={{
        borderRadius: 16,
        scale: 1.05,
        rotate: -3,
      }}
      transition={M3_SPRINGS.expressiveFastSpatial}
      className={`flex items-center justify-center shrink-0 rounded-[12px] transition-colors ${className}`}
    >
      {children}
    </motion.div>
  );
}

/**
 * Authentic Material 3 Expressive Switch.
 * Features a dynamic thumb that expands with spring physics when toggled on and displays a crisp check icon.
 */
export function M3Switch({
  checked,
  disabled = false,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex items-center w-12 h-7 rounded-full p-1 transition-colors duration-200 shrink-0 focus-visible:outline-2 focus-visible:outline-[#DF6842] focus-visible:outline-offset-2 ${
        checked
          ? 'bg-[#A9532F] border-2 border-[#A9532F]'
          : 'bg-[#F5E6DC] border-2 border-[#947B6E]'
      } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
    >
      <motion.span
        layout
        transition={M3_SPRINGS.expressiveFastSpatial}
        animate={{
          x: checked ? 18 : 0,
          width: checked ? 20 : 14,
          height: checked ? 20 : 14,
        }}
        className={`rounded-full flex items-center justify-center shadow-xs ${
          checked ? 'bg-[#FFF8F3] text-[#783D28]' : 'bg-[#7A6459] text-transparent'
        }`}
      >
        {checked && <Check className="w-3 h-3 stroke-[3]" />}
      </motion.span>
    </button>
  );
}

/**
 * Interactive M3 Expressive Ripple Button wrapper with shape-morph press animation.
 */
export function M3RippleButton({
  children,
  className = '',
  tone = 'dark',
  onClick,
  onMouseEnter,
  onFocus,
  onTouchStart,
  onPointerDown,
  type = 'button',
  disabled = false,
  title,
  ariaLabel,
  ariaExpanded,
  ariaHasPopup,
  role,
  morph = 'pill',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  children: React.ReactNode;
  className?: string;
  tone?: 'warm' | 'light' | 'dark';
  ariaLabel?: string;
  ariaExpanded?: boolean;
  ariaHasPopup?: 'menu' | 'dialog' | 'listbox' | boolean;
  morph?: 'pill' | 'fab' | 'none';
}) {
  const { ripples, triggerRipple } = useM3Ripple();
  const morphCls =
    morph === 'fab' ? 'm3-fab' : morph === 'pill' ? 'm3-morph-pill' : '';

  return (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      title={title}
      role={role}
      aria-label={ariaLabel ?? rest['aria-label']}
      aria-expanded={ariaExpanded ?? rest['aria-expanded']}
      aria-haspopup={ariaHasPopup ?? rest['aria-haspopup']}
      onPointerDown={(e) => {
        if (!disabled) triggerRipple(e);
        onPointerDown?.(e);
      }}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onFocus={onFocus}
      onTouchStart={onTouchStart}
      className={`relative overflow-hidden ${morphCls} ${className}`}
    >
      <M3RippleLayer ripples={ripples} tone={tone} />
      {children}
    </button>
  );
}

/**
 * Compact Material 3 Expressive inline wavy-dot loading indicator.
 * Replaces legacy `animate-spin` icons inside compact buttons, badges, and status chips.
 */
export function M3WavySpinner({
  label = 'Loading',
  tone = 'terracotta',
  size = 'sm',
  className = '',
}: {
  label?: string;
  tone?: 'terracotta' | 'dark' | 'light';
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  const dotColor =
    tone === 'light'
      ? 'bg-[#FFF8F3]'
      : tone === 'dark'
      ? 'bg-[#30251F]'
      : 'bg-[#DF6842]';
  const dotSize =
    size === 'xs'
      ? 'w-1 h-1'
      : size === 'md'
      ? 'w-2 h-2'
      : 'w-1.5 h-1.5';

  return (
    <span
      role="status"
      aria-label={label}
      className={`inline-flex items-center gap-[3px] shrink-0 ${className}`}
    >
      {[0, 1, 2].map((idx) => (
        <motion.span
          key={idx}
          aria-hidden="true"
          animate={{ y: [0, -3.5, 0], scale: [0.85, 1.15, 0.85] }}
          transition={{
            duration: 0.72,
            repeat: Infinity,
            delay: idx * 0.12,
            ease: 'easeInOut',
          }}
          className={`${dotSize} rounded-full ${dotColor}`}
        />
      ))}
    </span>
  );
}

export interface M3SelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

/**
 * Material 3 Expressive Spring Dropdown Menu (`M3Select`).
 * Replaces browser-native `<select>` controls with an elevated `22px` warm tonal menu,
 * spring open/close transitions, rotating chevron, and checkmarked active peach selection.
 */
export function M3Select({
  id,
  value,
  options,
  onChange,
  placeholder = 'Select option…',
  ariaLabel,
  disabled = false,
  size = 'md',
  tone = 'warm',
  align = 'left',
  className = '',
  menuClassName = '',
}: {
  id?: string;
  value: string;
  options: M3SelectOption[];
  onChange: (nextValue: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  tone?: 'warm' | 'dark';
  align?: 'left' | 'right';
  className?: string;
  menuClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selectedOption = options.find((opt) => opt.value === value) || null;

  React.useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const sizeCls =
    size === 'sm'
      ? 'min-h-[38px] px-3.5 py-1.5 text-[12px]'
      : 'min-h-[44px] px-4 py-2 text-[13px]';
  const triggerToneCls =
    tone === 'dark'
      ? 'bg-[#251C17] border-[#4A3A31] text-[#FFF8F3] hover:border-[#F47F55]'
      : 'bg-[#FFF8F3] border-[#E5CFC0] text-[#30251F] hover:border-[#DF6842] hover:bg-[#FFF2E9]';
  const menuToneCls =
    tone === 'dark'
      ? 'bg-[#241B17] border-[#4A3A31] text-[#FFF8F3]'
      : 'bg-[#FFFFFF] border-[#EBD6C8] text-[#30251F]';

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <M3RippleButton
        id={id}
        type="button"
        disabled={disabled}
        tone={tone === 'dark' ? 'light' : 'warm'}
        morph="pill"
        ariaLabel={ariaLabel}
        ariaExpanded={open}
        ariaHasPopup="listbox"
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`w-full inline-flex items-center justify-between gap-2 rounded-[12px] border font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#DF6842] focus-visible:outline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${sizeCls} ${triggerToneCls}`}
      >
        <span className="truncate text-left">
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <motion.svg
          animate={{ rotate: open ? 180 : 0 }}
          transition={M3_SPRINGS.expressiveFastSpatial}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="w-4 h-4 shrink-0 opacity-75"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </motion.svg>
      </M3RippleButton>

      <AnimatePresence>
        {open && (
          <motion.div
            key="m3-select-listbox"
            role="listbox"
            aria-label={ariaLabel || placeholder}
            initial={{ opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={M3_SPRINGS.expressiveFastSpatial}
            className={`absolute ${
              align === 'right' ? 'right-0' : 'left-0'
            } top-[calc(100%+6px)] z-50 min-w-full max-w-[340px] max-h-64 overflow-y-auto rounded-[20px] border p-1.5 shadow-[0_18px_40px_rgba(48,37,31,0.16)] space-y-0.5 ${menuToneCls} ${menuClassName}`}
          >
            {options.map((opt) => {
              const isSelected = opt.value === value;
              // Concentric radius: outer 20px - 6px (p-1.5) = 14px
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onClick={() => {
                    if (opt.disabled) return;
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full min-h-[38px] px-3 py-2 rounded-[14px] text-left flex items-center justify-between gap-2.5 text-[12.5px] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    isSelected
                      ? tone === 'dark'
                        ? 'bg-[#F47F55]/25 text-[#FFE1D0] font-semibold'
                        : 'bg-[#FFE1D0] text-[#30251F] font-semibold'
                      : tone === 'dark'
                      ? 'text-[#E7D5C8] hover:bg-[#342822]'
                      : 'text-[#30251F] hover:bg-[#FFF2E9]'
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{opt.label}</span>
                    {opt.description && (
                      <span
                        className={`block text-[11px] truncate ${
                          tone === 'dark' ? 'text-[#BCA89B]' : 'text-[#7A6459]'
                        }`}
                      >
                        {opt.description}
                      </span>
                    )}
                  </span>
                  {isSelected && (
                    <Check
                      className={`w-3.5 h-3.5 shrink-0 ${
                        tone === 'dark' ? 'text-[#F47F55]' : 'text-[#783D28]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * Material 3 Expressive Thick-Track Slider (`M3Slider`).
 * Features a 14px rounded warm track, terracotta active progress fill, optional stop indicators,
 * tactile pill thumb with spring press feedback, and a live value callout bubble.
 */
export function M3Slider({
  min = 0,
  max = 100,
  step = 1,
  value,
  onChange,
  ariaLabel,
  formatValue,
  stops,
  disabled = false,
  tone = 'warm',
  className = '',
}: {
  min?: number;
  max?: number;
  step?: number;
  value: number;
  onChange: (nextValue: number) => void;
  ariaLabel: string;
  formatValue?: (val: number) => string;
  stops?: number;
  disabled?: boolean;
  tone?: 'warm' | 'dark';
  className?: string;
}) {
  const [isPointerDown, setIsPointerDown] = useState(false);
  const [isActivelyDragging, setIsActivelyDragging] = useState(false);
  const pointerDownXRef = useRef<number | null>(null);
  const safeSpan = Math.max(max - min, 0.0001);
  const clamped = Math.min(max, Math.max(min, value));
  const percent = ((clamped - min) / safeSpan) * 100;
  const displayLabel = formatValue ? formatValue(clamped) : String(clamped);

  const trackBg = tone === 'dark' ? 'bg-[#3C2F28]' : 'bg-[#F0DED2]';
  const fillBg = tone === 'dark' ? 'bg-[#F47F55]' : 'bg-[#DF6842]';
  const thumbBg =
    tone === 'dark'
      ? 'bg-[#FFE1D0] border-[#241B17]'
      : 'bg-[#FFFFFF] border-[#DF6842]';

  // Deliberate smooth ease-in-out for track clicks, stop buttons, and keyboard steps;
  // silky damped ease-in-out while actively dragging so movement never snaps harshly.
  const positionTransition = isActivelyDragging
    ? { duration: 0.18, ease: [0.25, 0.1, 0.25, 1] as const }
    : { duration: 0.48, ease: [0.45, 0, 0.2, 1] as const };

  const morphTransition = {
    duration: 0.3,
    ease: [0.42, 0, 0.2, 1] as const,
  };

  const resetPointerState = () => {
    pointerDownXRef.current = null;
    setIsPointerDown(false);
    setIsActivelyDragging(false);
  };

  return (
    <div
      className={`relative flex items-center h-9 select-none ${
        disabled ? 'opacity-50' : ''
      } ${className}`}
    >
      {/* M3 Thick Track */}
      <div
        className={`relative w-full h-3.5 rounded-full overflow-hidden ${trackBg}`}
        aria-hidden="true"
      >
        <motion.div
          className={`h-full rounded-full ${fillBg}`}
          animate={{ width: `${percent}%` }}
          transition={positionTransition}
        />
        {typeof stops === 'number' && stops > 1 && (
          <div className="absolute inset-0 flex items-center justify-between px-1.5 pointer-events-none">
            {Array.from({ length: stops }).map((_, idx) => {
              const stopPct = (idx / (stops - 1)) * 100;
              const isFilled = stopPct <= percent;
              return (
                <span
                  key={idx}
                  className={`w-1 h-1 rounded-full transition-colors duration-300 ease-in-out ${
                    isFilled
                      ? 'bg-[#FFF8F3]/80'
                      : tone === 'dark'
                      ? 'bg-[#947B6E]/70'
                      : 'bg-[#783D28]/40'
                  }`}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Expressive Vertical Pill Thumb + Live Value Bubble */}
      <motion.div
        aria-hidden="true"
        animate={{
          left: `calc(${percent}% - 7px)`,
          scaleY: isPointerDown ? 1.15 : 1,
          scaleX: isPointerDown ? 0.88 : 1,
        }}
        transition={{
          left: positionTransition,
          scaleY: morphTransition,
          scaleX: morphTransition,
        }}
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 w-3.5 h-6 rounded-full border-2 shadow-[0_2px_8px_rgba(48,37,31,0.22)] ${thumbBg}`}
      >
        <AnimatePresence>
          {isPointerDown && (
            <motion.span
              key="m3-slider-value-bubble"
              initial={{ opacity: 0, y: 5, scale: 0.88 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.9 }}
              transition={morphTransition}
              className="absolute -top-8 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-[#30251F] text-[#FFF8F3] font-mono text-[10px] font-semibold whitespace-nowrap shadow-md"
            >
              {displayLabel}
            </motion.span>
          )}
        </AnimatePresence>
      </motion.div>

      {/* Accessible Native Range Input Overlay */}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={clamped}
        disabled={disabled}
        aria-label={ariaLabel}
        onPointerDown={(e) => {
          pointerDownXRef.current = e.clientX;
          setIsPointerDown(true);
          setIsActivelyDragging(false);
        }}
        onPointerMove={(e) => {
          if (
            pointerDownXRef.current !== null &&
            !isActivelyDragging &&
            Math.abs(e.clientX - pointerDownXRef.current) > 6
          ) {
            setIsActivelyDragging(true);
          }
        }}
        onPointerUp={resetPointerState}
        onPointerCancel={resetPointerState}
        onBlur={resetPointerState}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
      />
    </div>
  );
}

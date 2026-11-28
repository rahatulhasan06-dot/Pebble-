'use client';

import React from 'react';
import { ProviderType, WorkspaceDefinition } from '@/lib/types';

/**
 * Simple, recognizable rounded abstract pebble SVG logo in #F47F55 apricot.
 */
export function PebbleBrandLogo({ size = 34 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      {/* Organic asymmetrical rounded pebble silhouette */}
      <path
        d="M21.5 3.5C30.8 3.5 36.5 9.8 36.5 18.8C36.5 28.4 29.4 36.5 18.8 36.5C9.2 36.5 3.5 30.2 3.5 21.2C3.5 11.4 11.8 3.5 21.5 3.5Z"
        fill="#F47F55"
      />
      {/* Subtle inner contour highlight */}
      <path
        d="M22.2 8.2C27.6 8.2 31.2 11.9 31.2 17.1C31.2 21.2 28.4 24.8 23.8 24.8C19.2 24.8 16.5 21.6 16.5 17.4C16.5 12.1 17.5 8.2 22.2 8.2Z"
        fill="#FFE1D0"
        fillOpacity="0.28"
      />
      {/* Minimal geometric pebble eyes / balance points */}
      <circle cx="15.5" cy="19.5" r="2.1" fill="#FFF8F3" />
      <circle cx="24.5" cy="19.5" r="2.1" fill="#FFF8F3" />
      <path
        d="M17.8 24.2C19.1 25.3 20.9 25.3 22.2 24.2"
        stroke="#FFF8F3"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Minimal, friendly geometric SVG symbol avatar for AI models.
 * Uses #F3E6DE neutral warm-gray for inactive models and #F47F55 Warm Apricot for active models.
 */
export function ModelGeometricAvatar({
  provider,
  isActive = false,
  size = 32,
}: {
  provider: ProviderType;
  isActive?: boolean;
  size?: number;
}) {
  const bgColor = isActive ? '#F47F55' : '#F3E6DE';
  const strokeOrFill = isActive ? '#FFFFFF' : '#783D28';

  return (
    <div
      style={{ width: size, height: size, backgroundColor: bgColor }}
      className="rounded-full flex items-center justify-center shrink-0 transition-colors border border-[#F0DED2]"
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.54)}
        height={Math.round(size * 0.54)}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {provider === 'gemini' && (
          /* Four-point geometric diamond star */
          <path
            d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z"
            stroke={strokeOrFill}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        )}
        {provider === 'openai' && (
          /* Concentric hexagonal prism */
          <>
            <polygon
              points="12,2.5 20.2,7.2 20.2,16.8 12,21.5 3.8,16.8 3.8,7.2"
              stroke={strokeOrFill}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="12" r="3" fill={strokeOrFill} />
          </>
        )}
        {provider === 'anthropic' && (
          /* Clean architectural A-frame delta */
          <>
            <path
              d="M12 4L20 19H4L12 4Z"
              stroke={strokeOrFill}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <line
              x1="8"
              y1="14"
              x2="16"
              y2="14"
              stroke={strokeOrFill}
              strokeWidth="2"
              strokeLinecap="round"
            />
          </>
        )}
        {provider === 'openrouter' && (
          /* Intersecting routing rings */
          <>
            <circle
              cx="9.5"
              cy="12"
              r="5.5"
              stroke={strokeOrFill}
              strokeWidth="2"
            />
            <circle
              cx="14.5"
              cy="12"
              r="5.5"
              stroke={strokeOrFill}
              strokeWidth="2"
            />
          </>
        )}
        {provider === 'custom' && (
          /* Isometric cube / custom node */
          <>
            <rect
              x="4.5"
              y="4.5"
              width="15"
              height="15"
              rx="4"
              stroke={strokeOrFill}
              strokeWidth="2"
            />
            <circle cx="9.5" cy="9.5" r="1.5" fill={strokeOrFill} />
            <circle cx="14.5" cy="14.5" r="1.5" fill={strokeOrFill} />
            <path
              d="M9.5 14.5L14.5 9.5"
              stroke={strokeOrFill}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>
    </div>
  );
}

/**
 * Geometric SVG symbol for each of the 11 specialized Playground workspaces.
 */
export function WorkspaceGeometricIcon({
  iconType,
  isActive = false,
}: {
  iconType: WorkspaceDefinition['iconType'];
  isActive?: boolean;
}) {
  const stroke = isActive ? '#F47F55' : '#783D28';

  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {iconType === 'code' && (
        <>
          <path
            d="M8 8L4 12L8 16M16 8L20 12L16 16"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M13.5 6L10.5 18"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      )}
      {iconType === 'image' && (
        <>
          <rect
            x="3.5"
            y="3.5"
            width="17"
            height="17"
            rx="4"
            stroke={stroke}
            strokeWidth="2"
          />
          <circle cx="9" cy="9" r="2" fill={stroke} />
          <path
            d="M4.5 17.5L10.5 12L15 16L17.5 13.5L20 16"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {iconType === 'video' && (
        <>
          <rect
            x="3"
            y="5"
            width="13"
            height="14"
            rx="3"
            stroke={stroke}
            strokeWidth="2"
          />
          <path
            d="M16 10L21 7V17L16 14V10Z"
            stroke={stroke}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </>
      )}
      {iconType === 'docs' && (
        <>
          <rect
            x="5"
            y="3"
            width="14"
            height="18"
            rx="3"
            stroke={stroke}
            strokeWidth="2"
          />
          <path
            d="M8.5 8H15.5M8.5 12H15.5M8.5 16H12.5"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      )}
      {iconType === 'data' && (
        <>
          <path
            d="M4 19.5H20"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <rect
            x="6"
            y="11"
            width="3"
            height="6"
            rx="1"
            stroke={stroke}
            strokeWidth="2"
          />
          <rect
            x="11"
            y="6"
            width="3"
            height="11"
            rx="1"
            stroke={stroke}
            strokeWidth="2"
          />
          <rect
            x="16"
            y="8.5"
            width="3"
            height="8.5"
            rx="1"
            stroke={stroke}
            strokeWidth="2"
          />
        </>
      )}
      {iconType === 'tutor' && (
        <>
          <path
            d="M12 4L3 8.5L12 13L21 8.5L12 4Z"
            stroke={stroke}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M6.5 10.5V16.5C6.5 18.2 9 19.5 12 19.5C15 19.5 17.5 18.2 17.5 16.5V10.5"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      )}
      {iconType === 'business' && (
        <>
          <rect
            x="3.5"
            y="7.5"
            width="17"
            height="12.5"
            rx="3"
            stroke={stroke}
            strokeWidth="2"
          />
          <path
            d="M9 7.5V5.5C9 4.4 9.9 3.5 11 3.5H13C14.1 3.5 15 4.4 15 5.5V7.5"
            stroke={stroke}
            strokeWidth="2"
          />
          <path
            d="M3.5 13H20.5"
            stroke={stroke}
            strokeWidth="2"
          />
        </>
      )}
      {iconType === 'research' && (
        <>
          <circle cx="11" cy="11" r="6.5" stroke={stroke} strokeWidth="2" />
          <path
            d="M16 16L20.5 20.5"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M8.5 11H13.5M11 8.5V13.5"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </>
      )}
      {iconType === 'voice' && (
        <>
          <path
            d="M5 10V14M9 7V17M13 4.5V19.5M17 8V16M21 10.5V13.5"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      )}
      {iconType === 'prompt' && (
        <>
          <rect
            x="3.5"
            y="4.5"
            width="17"
            height="15"
            rx="3.5"
            stroke={stroke}
            strokeWidth="2"
          />
          <path
            d="M7.5 9.5L10.5 12L7.5 14.5M12.5 14.5H16.5"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {iconType === 'agent' && (
        <>
          <circle cx="12" cy="6.5" r="3" stroke={stroke} strokeWidth="2" />
          <circle cx="6.5" cy="17.5" r="3" stroke={stroke} strokeWidth="2" />
          <circle cx="17.5" cy="17.5" r="3" stroke={stroke} strokeWidth="2" />
          <path
            d="M10.5 9L7.8 14.8M13.5 9L16.2 14.8M9.5 17.5H14.5"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

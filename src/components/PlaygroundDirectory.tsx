'use client';

import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Search,
  ArrowUpRight,
  CheckCircle2,
  X,
} from 'lucide-react';
import {
  PLAYGROUND_WORKSPACES,
  WorkspaceDefinition,
  WorkspaceId,
  ChatThread,
} from '@/lib/types';
import { WorkspaceGeometricIcon } from './PebbleBrand';
import { prefetchWorkspaceChunk } from '@/lib/workspace-prefetch';
import {
  M3_SPRINGS,
  PlaygroundCategory,
  PLAYGROUND_CATEGORY_OPTIONS,
  filterWorkspacesByCategory,
  getWorkspaceCategory,
} from '@/lib/m3-motion';
import {
  M3SegmentedGroup,
  M3ExpressiveShapeBadge,
  M3RippleLayer,
  M3RippleButton,
  useM3Ripple,
} from './m3/M3ExpressivePrimitives';

function ExpressiveWorkspaceCard({
  ws,
  idx,
  isSelected,
  savedCount,
  onSelectWorkspace,
}: {
  ws: WorkspaceDefinition;
  idx: number;
  isSelected: boolean;
  savedCount: number;
  onSelectWorkspace: (workspaceId: WorkspaceId) => void;
}) {
  const { ripples, triggerRipple } = useM3Ripple();

  return (
    <motion.button
      layout
      key={ws.id}
      type="button"
      initial={{ opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{
        layout: M3_SPRINGS.expressiveDefaultSpatial,
        opacity: { duration: 0.2 },
        y: {
          ...M3_SPRINGS.expressiveDefaultSpatial,
          delay: Math.min(idx * 0.028, 0.2),
        },
        scale: M3_SPRINGS.expressiveFastSpatial,
      }}
      whileHover={{ y: -3 }}
      whileTap={{ scale: 0.975 }}
      onPointerDown={triggerRipple}
      onMouseEnter={() => prefetchWorkspaceChunk(ws.id)}
      onFocus={() => prefetchWorkspaceChunk(ws.id)}
      onTouchStart={() => prefetchWorkspaceChunk(ws.id)}
      onClick={() => onSelectWorkspace(ws.id)}
      className={`relative overflow-hidden group text-left rounded-[28px] p-5 border cursor-pointer flex flex-col justify-between min-h-[208px] focus-visible:outline-2 focus-visible:outline-[#DF6842] focus-visible:outline-offset-2 transition-colors ${
        isSelected
          ? 'bg-[#FFF0E5] border-[#DF6842] ring-1 ring-[#DF6842]/60 shadow-[0_6px_22px_rgba(223,104,66,0.12)]'
          : 'bg-[#FFFFFF] border-[#EBD6C8] hover:bg-[#FFFBF8] hover:border-[#F47F55] shadow-[0_2px_10px_rgba(48,37,31,0.03)] hover:shadow-[0_10px_28px_rgba(48,37,31,0.08)]'
      }`}
    >
      <M3RippleLayer ripples={ripples} tone="warm" />

      <div className="relative z-10 space-y-4 w-full">
        <div className="flex items-start justify-between gap-3">
          <M3ExpressiveShapeBadge
            isActive={isSelected}
            className={`w-12 h-12 rounded-[12px] ${
              isSelected
                ? 'bg-[#FFE1D0] text-[#783D28]'
                : 'bg-[#F6E2D4] group-hover:bg-[#FFE1D0] text-[#783D28]'
            }`}
          >
            <WorkspaceGeometricIcon
              iconType={ws.iconType}
              isActive={isSelected}
            />
          </M3ExpressiveShapeBadge>

          <span className="w-10 h-10 rounded-[12px] bg-[#FFF2E9] group-hover:bg-[#F47F55] flex items-center justify-center text-[#783D28] group-hover:text-[#30251F] transition-all duration-200 group-hover:scale-105">
            <ArrowUpRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <h2 className="font-heading font-bold text-[18px] text-[#30251F] group-hover:text-[#A9532F] transition-colors leading-snug">
              {ws.title}
            </h2>
            {isSelected && (
              <CheckCircle2 className="w-4 h-4 text-[#A9532F] shrink-0" />
            )}
          </div>
          <p className="text-[14px] leading-relaxed text-[#6E584E]">
            {ws.description}
          </p>
        </div>
      </div>

      <div className="relative z-10 pt-4 mt-5 border-t border-[#F0DED2] flex items-center justify-between gap-2 text-[12px] w-full">
        <span className="text-[#783D28] font-semibold truncate">
          {ws.specialtyBadge}
        </span>
        <span className="font-mono text-[#7A6459] shrink-0 tabular-nums">
          {savedCount > 0
            ? `${savedCount} thread${savedCount === 1 ? '' : 's'}`
            : 'Launch'}
        </span>
      </div>
    </motion.button>
  );
}

export function PlaygroundDirectory({
  activeWorkspaceId,
  threads,
  onSelectWorkspace,
}: {
  activeWorkspaceId: WorkspaceId;
  threads: ChatThread[];
  onSelectWorkspace: (workspaceId: WorkspaceId) => void;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<PlaygroundCategory>('all');

  const categoryOptionsWithCounts = useMemo(
    () =>
      PLAYGROUND_CATEGORY_OPTIONS.map((opt) => ({
        ...opt,
        count:
          opt.id === 'all'
            ? PLAYGROUND_WORKSPACES.length
            : PLAYGROUND_WORKSPACES.filter(
                (ws) => getWorkspaceCategory(ws.id) === opt.id
              ).length,
      })),
    []
  );

  const filteredWorkspaces = useMemo(
    () =>
      filterWorkspacesByCategory(
        PLAYGROUND_WORKSPACES,
        activeCategory,
        searchQuery
      ),
    [activeCategory, searchQuery]
  );

  const getThreadCountForWorkspace = (id: WorkspaceId) =>
    threads.filter((t) => t.workspaceId === id && t.messages.length > 0).length;

  return (
    <div className="flex-1 overflow-y-auto bg-[#FFF8F3] px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Material 3 Expressive Directory Header */}
        <div className="space-y-5 pb-5 border-b border-[#EBD6C8]">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-1.5">
              <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#783D28]">
                Specialized Studios · {PLAYGROUND_WORKSPACES.length} Workspaces
              </div>
              <h1 className="font-heading font-extrabold text-[28px] sm:text-[34px] text-[#30251F] tracking-tight leading-[1.1] text-balance">
                Playground Workspaces
              </h1>
              <p className="text-[14px] sm:text-[15px] text-[#6E584E] max-w-2xl leading-relaxed">
                Pick a dedicated studio pre-configured with domain tools, starter prompts, and isolated conversation history powered by your own API keys.
              </p>
            </div>

            {/* M3 Expressive Concentric Search Bar (outer 14px - 4px inset = 10px clear button) */}
            <div className="relative w-full md:w-80 shrink-0">
              <Search className="w-4 h-4 text-[#783D28] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search studios..."
                className="w-full min-h-[46px] pl-11 pr-10 py-2.5 rounded-[14px] bg-[#FFFFFF] border border-[#EBD6C8] text-[14px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:border-[#DF6842] focus:ring-2 focus:ring-[#F47F55]/25 shadow-[0_2px_8px_rgba(48,37,31,0.03)] transition-all"
                aria-label="Search Playground workspaces"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear workspace search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] rounded-[10px] flex items-center justify-center text-[#7A6459] hover:bg-[#FFF0E5] hover:text-[#30251F]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Interactive Material 3 Expressive Segmented Category Filter */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <M3SegmentedGroup
              options={categoryOptionsWithCounts}
              value={activeCategory}
              onChange={setActiveCategory}
              layoutGroupId="playground-category-pill"
              ariaLabel="Filter workspaces by discipline"
            />
            <span className="text-[12px] font-mono text-[#7A6459] tabular-nums">
              Showing {filteredWorkspaces.length} of {PLAYGROUND_WORKSPACES.length}
            </span>
          </div>
        </div>

        {/* Expressive Animated Grid */}
        {filteredWorkspaces.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-10 text-center space-y-3"
          >
            <p className="font-heading font-bold text-[18px] text-[#30251F]">
              No matching workspaces found
            </p>
            <p className="text-[14px] text-[#6E584E]">
              No workspace matched &ldquo;{searchQuery}&rdquo; in this category.
            </p>
            <M3RippleButton
              tone="warm"
              onClick={() => {
                setSearchQuery('');
                setActiveCategory('all');
              }}
              className="min-h-[44px] px-5 py-2.5 bg-[#FFE1D0] text-[#783D28] text-[13px] font-semibold hover:bg-[#F47F55] hover:text-[#30251F]"
            >
              Reset Filters
            </M3RippleButton>
          </motion.div>
        ) : (
          <motion.div
            layout
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5"
          >
            <AnimatePresence mode="popLayout">
              {filteredWorkspaces.map((ws: WorkspaceDefinition, idx: number) => (
                <ExpressiveWorkspaceCard
                  key={ws.id}
                  ws={ws}
                  idx={idx}
                  isSelected={activeWorkspaceId === ws.id}
                  savedCount={getThreadCountForWorkspace(ws.id)}
                  onSelectWorkspace={onSelectWorkspace}
                />
              ))}
            </AnimatePresence>
          </motion.div>
        )}
      </div>
    </div>
  );
}

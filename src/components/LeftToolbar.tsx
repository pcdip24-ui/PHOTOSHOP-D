import React, { useEffect, useRef, useState } from 'react';
import { ToolId } from '../engine/types';
import { ALL_TOOLS, TOOL_SLOTS, ToolSlot } from '../engine/toolRegistry';

interface LeftToolbarProps {
  activeTool: ToolId;
  onSelectTool: (id: ToolId) => void;
  foregroundColor: string;
  backgroundColor: string;
  onSwapColors: () => void;
  onResetColors: () => void;
  onOpenColorPicker: (target: 'fg' | 'bg') => void;
  editingMask: boolean;
  onToggleEditMask: () => void;
  hasActiveLayerMask: boolean;
  toolbarMode?: 'auto' | 'single' | 'double';
  viewportHeight?: number;
}

/**
 * Authentic Adobe Photoshop–style monochrome crisp SVG icons (20×20 viewBox).
 * Matches the silhouettes, visual weight, and proportions of the uploaded toolbar design.
 */
function PsIcon({ toolId, slotId }: { toolId: ToolId; slotId: string }) {
  const base = 'w-[18px] h-[18px] shrink-0';

  switch (toolId) {
    case 'move':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M10 1.8l2.7 3.1h-1.8v4.2h4.2V7.3l3.1 2.7-3.1 2.7v-1.8h-4.2v4.2h1.8L10 18.2l-2.7-3.1h1.8v-4.2H4.9v1.8L1.8 10l3.1-2.7v1.8h4.2V4.9H7.3L10 1.8z" />
        </svg>
      );

    case 'marquee-rect':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.3 1.7">
          <rect x="3" y="4.2" width="14" height="11.6" rx="0.5" />
        </svg>
      );

    case 'marquee-ellipse':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.4 1.6">
          <ellipse cx="10" cy="10" rx="7.2" ry="5.5" />
        </svg>
      );

    case 'marquee-row':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.2 1.6">
          <line x1="2.2" y1="10" x2="17.8" y2="10" />
        </svg>
      );

    case 'marquee-col':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.2 1.6">
          <line x1="10" y1="2.2" x2="10" y2="17.8" />
        </svg>
      );

    case 'lasso':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5.4 13.6c-2.3-1-3.3-3.1-2.1-5.1C4.7 6.1 8.5 4.8 12.1 5.4c3.4.5 5.4 2.5 4.8 4.8-.6 2.3-3.9 4-7.6 3.9-1.5 0-2.9-.2-3.9-.5z" />
          <ellipse cx="5.9" cy="14" rx="1.4" ry="1.1" />
          <path d="M6.3 15.1c.2 1.3-.3 2.2-1.1 2.9" />
        </svg>
      );

    case 'lasso-poly':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round">
          <path d="M3 8.5L11.5 3.5l5.5 5-3.2 7.5H6.2L3 8.5z" />
          <circle cx="6.2" cy="16" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'lasso-magnetic':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4.2 12.5c-1.8-1-2.2-3.2-.8-4.9C5 5.6 9 4.7 12.4 5.6c3.1.8 4.8 2.8 4 4.8" />
          <path d="M11 12.2v2.4a2.4 2.4 0 0 0 4.8 0v-2.4" strokeWidth="1.8" />
          <line x1="10.2" y1="12.2" x2="11.9" y2="12.2" strokeWidth="1.8" />
          <line x1="14.9" y1="12.2" x2="16.6" y2="12.2" strokeWidth="1.8" />
        </svg>
      );

    case 'quick-select':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15.4 3.4l1.2 1.2-6.7 6.7-1.2-1.2 6.7-6.7z" fill="currentColor" stroke="none" />
          <path d="M8.7 10.1c-.9-.4-2.1-.1-2.7.8-.6.9-.6 2.1-1.6 3.1 1.4.2 2.9 0 3.9-.9.8-.8 1-2 .4-3z" fill="currentColor" stroke="none" />
          <path d="M4.5 14.3a5.8 5.8 0 0 1 8.5-7.8" strokeWidth="1.25" strokeDasharray="1.8 1.6" />
        </svg>
      );

    case 'magic-wand':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M4.1 16.9L12.6 8.4l-1.9-1.9-8.5 8.5a1.35 1.35 0 0 0 1.9 1.9z" />
          <path d="M14.3 4.8l.5 1.6 1.6.5-1.6.5-.5 1.6-.5-1.6-1.6-.5 1.6-.5.5-1.6z" />
          <path d="M10.4 2.4l.4 1.2 1.2.4-1.2.4-.4 1.2-.4-1.2-1.2-.4 1.2-.4.4-1.2z" />
          <path d="M16.2 9.4l.35 1.05 1.05.35-1.05.35-.35 1.05-.35-1.05-1.05-.35 1.05-.35.35-1.05z" />
        </svg>
      );

    case 'object-select':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.8" y="3.2" width="14.4" height="13.6" strokeWidth="1.25" strokeDasharray="2.2 1.7" />
          <path d="M7.6 13.8V6.2l6.2 4.3-2.6.5-1.4 2.3-2.2.5z" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'crop':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M5.2 2.2h1.9v10.7h10.7v1.9H14.8v3h-1.9v-3H5.2V7.1h-3V5.2h3v-3zm3.3 3h6.3v6.3h-1.9V7.1H8.5V5.2z" />
        </svg>
      );

    case 'perspective-crop':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <path d="M4.5 16L6 4.5h8l1.5 11.5H4.5z" />
          <line x1="2.2" y1="6.5" x2="17.8" y2="6.5" strokeWidth="1.2" />
          <line x1="2.2" y1="14" x2="17.8" y2="14" strokeWidth="1.2" />
        </svg>
      );

    case 'slice':
    case 'slice-select':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M15.8 3.2l1.4 1.4-7.4 7.4-1.4-1.4 7.4-7.4z" />
          <path d="M7.5 11.5l1.8 1.8-6.1 3.7 1.2-3.4 3.1-2.1z" />
        </svg>
      );

    case 'eyedropper':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11.6 5.2l3.2 3.2" strokeWidth="1.7" />
          <path d="M13.2 6.8l2.5-2.5a1.65 1.65 0 0 0-2.3-2.3L10.9 4.5l2.3 2.3z" fill="currentColor" stroke="none" />
          <path d="M10.7 6.3l3 3-6.6 6.6-3.7.7.7-3.7 6.6-6.6z" strokeWidth="1.4" />
        </svg>
      );

    case 'spot-heal':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeLinecap="round">
          <path d="M4.2 10.6a4 4 0 0 1 5.4-5.4" strokeWidth="1.3" strokeDasharray="1.5 1.5" />
          <g transform="rotate(-45 10.6 10.8)">
            <rect x="4.6" y="7.8" width="12" height="6" rx="2" fill="currentColor" stroke="none" />
            <rect x="8.8" y="7.8" width="3.6" height="6" fill="#3a3a3a" stroke="none" opacity="0.55" />
            <circle cx="9.8" cy="9.8" r="0.55" fill="currentColor" stroke="none" />
            <circle cx="11.4" cy="9.8" r="0.55" fill="currentColor" stroke="none" />
            <circle cx="9.8" cy="11.8" r="0.55" fill="currentColor" stroke="none" />
            <circle cx="11.4" cy="11.8" r="0.55" fill="currentColor" stroke="none" />
          </g>
        </svg>
      );

    case 'heal-brush':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <g transform="rotate(-45 10 10)">
            <rect x="3.5" y="6.8" width="13" height="6.4" rx="2.2" />
            <rect x="8.1" y="6.8" width="3.8" height="6.4" fill="#3a3a3a" opacity="0.55" />
            <circle cx="9.2" cy="9" r="0.6" />
            <circle cx="10.8" cy="9" r="0.6" />
            <circle cx="9.2" cy="11" r="0.6" />
            <circle cx="10.8" cy="11" r="0.6" />
          </g>
        </svg>
      );

    case 'patch':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.35" strokeDasharray="2.1 1.5">
          <rect x="4" y="4.5" width="12" height="11" rx="3" />
          <line x1="8" y1="8.5" x2="12" y2="11.5" strokeDasharray="none" strokeWidth="1.2" />
          <line x1="12" y1="8.5" x2="8" y2="11.5" strokeDasharray="none" strokeWidth="1.2" />
        </svg>
      );

    case 'content-aware-remove':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
          <path d="M12.8 4.4l2.8 2.8-6.8 6.8H6v-2.8l6.8-6.8z" fill="currentColor" stroke="none" />
          <path d="M15.2 2.4l.4 1.1 1.1.4-1.1.4-.4 1.1-.4-1.1-1.1-.4 1.1-.4.4-1.1z" fill="currentColor" stroke="none" />
          <line x1="3" y1="16.2" x2="17" y2="16.2" strokeWidth="1.3" />
        </svg>
      );

    case 'red-eye':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M2.5 10s2.8-4.5 7.5-4.5S17.5 10 17.5 10s-2.8 4.5-7.5 4.5S2.5 10 2.5 10z" />
          <circle cx="10" cy="10" r="2.2" fill="currentColor" />
        </svg>
      );

    case 'brush':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M15.7 3.1a1.4 1.4 0 0 1 2 2l-6.9 7.2c-.3.3-.7.3-1 0l-.5-.5c-.3-.3-.3-.7 0-1l6.4-7.7z" />
          <path d="M8.5 11.4c-1.8-.3-3.4.5-3.8 2.2-.2 1-.6 2.1-2.1 2.9 1.9.7 4.4.3 5.9-1.1 1.2-1.1 1.4-2.8 0-4z" />
        </svg>
      );

    case 'pencil':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M14.1 3.3l2.6 2.6-9.2 9.2-3.5.9.9-3.5 9.2-9.2zM15.2 2.2a1.3 1.3 0 0 1 1.8 0l.8.8a1.3 1.3 0 0 1 0 1.8l-.6.6-2.6-2.6.6-.6z" />
        </svg>
      );

    case 'color-replace':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M15.6 3.2a1.3 1.3 0 0 1 1.8 1.8l-6.1 6.4-1.4-1.4 5.7-6.8z" />
          <path d="M8.6 11.3c-1.5-.2-2.9.5-3.2 2-.2.9-.5 1.8-1.8 2.5 1.7.6 3.8.2 5-1 1-.9 1.1-2.4 0-3.5z" />
          <path d="M4.2 6.8l2-2M4.2 6.8l2 2M4.2 6.8h4.2" stroke="currentColor" strokeWidth="1.25" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'mixer-brush':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M15.7 3.1a1.3 1.3 0 0 1 1.8 1.8l-6.3 6.6-1.4-1.4 5.9-7z" />
          <path d="M8.5 11.4c-1.6-.2-3 .5-3.3 2-.2.9-.5 1.9-1.8 2.6 1.7.6 3.9.2 5.2-1 1-.9 1.1-2.4-.1-3.6z" />
          <path d="M5.2 4.1c-.8 1.1-1.5 1.9-1.5 2.7a1.5 1.5 0 0 0 3 0c0-.8-.7-1.6-1.5-2.7z" />
        </svg>
      );

    case 'clone-stamp':
    case 'pattern-stamp':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M10 2.6a2.3 2.3 0 0 1 2.2 3c-.3.9-.9 1.6-.9 2.6 0 .8.4 1.3 1 1.6l2.4 1.1c.7.3 1.2 1 1.2 1.8v1.4H4.1v-1.4c0-.8.5-1.5 1.2-1.8l2.4-1.1c.6-.3 1-.8 1-1.6 0-1-.6-1.7-.9-2.6A2.3 2.3 0 0 1 10 2.6z" />
          <rect x="3.5" y="15.3" width="13" height="1.8" rx="0.5" />
        </svg>
      );

    case 'eraser':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11.8 3.6l4.6 4.6-6.9 6.9a1.4 1.4 0 0 1-2 0l-3.1-3.1a1.4 1.4 0 0 1 0-2l7.4-6.4z" strokeWidth="1.4" />
          <path d="M11.8 3.6l4.6 4.6-3.7 3.7-4.6-4.6 3.7-3.7z" fill="currentColor" stroke="none" />
          <line x1="8.8" y1="16.2" x2="17" y2="16.2" strokeWidth="1.4" />
        </svg>
      );

    case 'bg-eraser':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10.4 3.4l4.2 4.2-6.1 6.1a1.2 1.2 0 0 1-1.7 0l-2.8-2.8a1.2 1.2 0 0 1 0-1.7l6.4-5.8z" strokeWidth="1.35" />
          <path d="M10.4 3.4l4.2 4.2-3.2 3.2-4.2-4.2 3.2-3.2z" fill="currentColor" stroke="none" />
          <circle cx="14.5" cy="14.5" r="2.2" strokeWidth="1.2" />
          <line x1="12.5" y1="12.5" x2="16.5" y2="16.5" strokeWidth="1.2" />
        </svg>
      );

    case 'magic-eraser':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10.8 4.4l4.1 4.1-6.1 6.1a1.2 1.2 0 0 1-1.7 0l-2.8-2.8a1.2 1.2 0 0 1 0-1.7l6.5-5.7z" strokeWidth="1.35" />
          <path d="M10.8 4.4l4.1 4.1-3.1 3.1-4.1-4.1 3.1-3.1z" fill="currentColor" stroke="none" />
          <path d="M15.8 2.2l.4 1.1 1.1.4-1.1.4-.4 1.1-.4-1.1-1.1-.4 1.1-.4.4-1.1z" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'paint-bucket':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7.2 6.4c0-2.1 1.1-3.4 2.2-3.4s2 1.3 2 3.4" strokeWidth="1.25" />
          <path d="M4.2 10.6l5.4-5.4 5.2 5.2-5.4 5.4a1.2 1.2 0 0 1-1.7 0l-3.5-3.5a1.2 1.2 0 0 1 0-1.7z" strokeWidth="1.45" />
          <path d="M16.2 11.4c-.9 1.5-1.4 2.4-1.4 3.2a1.4 1.4 0 0 0 2.8 0c0-.8-.5-1.7-1.4-3.2z" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'gradient':
      return (
        <svg viewBox="0 0 20 20" className={base}>
          <defs>
            <linearGradient id="psGradTool" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="currentColor" stopOpacity="1" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.12" />
            </linearGradient>
          </defs>
          <rect x="2.6" y="4.2" width="14.8" height="11.6" rx="0.8" fill="url(#psGradTool)" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );

    case 'blur-tool':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M10 2.4c-2.6 3.7-5.4 7-5.4 10.1a5.4 5.4 0 0 0 10.8 0C15.4 9.4 12.6 6.1 10 2.4z" />
        </svg>
      );

    case 'sharpen-tool':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M10 2.6L16.8 16H3.2L10 2.6z" />
        </svg>
      );

    case 'smudge-tool':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M9.6 2.8a1.3 1.3 0 0 1 1.3 1.3v5.4h1.1a1.2 1.2 0 0 1 1.2 1.2v.6h1a1.1 1.1 0 0 1 1.1 1.1v1.7a3.4 3.4 0 0 1-3.4 3.4H8.6a3.4 3.4 0 0 1-3.3-2.6l-1.1-3.5a1.2 1.2 0 0 1 1.1-1.6c.5 0 1 .3 1.2.8l.9 1.6h.9V4.1a1.3 1.3 0 0 1 1.3-1.3z" />
        </svg>
      );

    case 'dodge':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <circle cx="11.6" cy="7.6" r="4.5" />
          <path d="M8.8 10.4L3.2 16l1.3 1.3 5.6-5.6-1.3-1.3z" />
        </svg>
      );

    case 'burn':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M7.5 10.2c-.8-1.1-.6-2.7.5-3.4l2.1-1.4c1.3-.9 3.1-.5 3.9.8l.4.6c.9 1.4 1.1 3.2.5 4.8l-.6 1.6a3.2 3.2 0 0 1-3 2.1H7.9a2.5 2.5 0 0 1-2.5-2.5v-.5c0-.9.5-1.6 1.2-2.1h.9z" />
          <circle cx="8.2" cy="11.2" r="1.4" fill="#3a3a3a" opacity="0.55" />
        </svg>
      );

    case 'sponge':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.4">
          <rect x="3.5" y="6" width="13" height="8" rx="4" />
          <circle cx="7.4" cy="9.2" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="10.8" cy="11.2" r="1" fill="currentColor" stroke="none" />
          <circle cx="13" cy="8.7" r="0.65" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'pen':
    case 'freeform-pen':
    case 'curvature-pen':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4.2 15.8L7.1 7.6l6.7-3.4 2.1 2.1-3.4 6.7-8.3 2.8z" />
          <line x1="4.2" y1="15.8" x2="9.4" y2="10.6" />
          <circle cx="10.3" cy="9.7" r="1.15" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'add-anchor':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.6 15.4L6.3 7.8l6.2-3.2 1.9 1.9-3.2 6.2-7.6 2.7z" />
          <path d="M15.2 12.2v4.6M12.9 14.5h4.6" strokeWidth="1.5" />
        </svg>
      );

    case 'delete-anchor':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.6 15.4L6.3 7.8l6.2-3.2 1.9 1.9-3.2 6.2-7.6 2.7z" />
          <path d="M12.9 14.5h4.6" strokeWidth="1.5" />
        </svg>
      );

    case 'convert-point':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4.2 15.8L9.6 4.4l6.2 11.4" />
        </svg>
      );

    case 'type-horizontal':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M4.2 3.2h11.6v3.1h-1.3c-.2-.9-.5-1.5-1.1-1.7-.4-.1-1.1-.2-2-.2h-.4v10.1c0 .8.1 1.2.4 1.4.2.2.8.3 1.5.3v1H7.1v-1c.7 0 1.2-.1 1.5-.3.3-.2.4-.7.4-1.4V4.4h-.4c-.9 0-1.6.1-2 .2-.6.2-.9.8-1.1 1.7H4.2V3.2z" />
        </svg>
      );

    case 'type-vertical':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M3.2 3.2h8.8v2.6h-1c-.2-.7-.4-1.1-.9-1.2-.3-.1-.8-.1-1.4-.1h-.2v8.8c0 .6.1 1 .3 1.1.2.2.6.2 1.1.2v.9H5.3v-.9c.5 0 .9-.1 1.1-.2.2-.2.3-.5.3-1.1V4.5h-.2c-.6 0-1.1 0-1.4.1-.5.1-.7.5-.9 1.2h-1V3.2z" />
          <path d="M15.4 6v9.2l1.6-1.6.9.9-3.1 3.1-3.1-3.1.9-.9 1.6 1.6V6h1.2z" />
        </svg>
      );

    case 'type-mask':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.25" strokeDasharray="2 1.3">
          <path d="M4.2 3.2h11.6v3h-2.5V5h-2.1v10.2h1.6v1.6H7.2v-1.6h1.6V5H6.7v1.2H4.2v-3z" />
        </svg>
      );

    case 'path-select':
      return (
        <svg viewBox="0 0 20 20" className={base}>
          <path
            d="M5.5 2.7l9.8 8.3-4.3.7 2.4 4.5-2.1 1.1-2.4-4.5-3.4 2.9V2.7z"
            fill="#1f1f1f"
            stroke="#e8e8e8"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'direct-select':
      return (
        <svg viewBox="0 0 20 20" className={base}>
          <path
            d="M5.5 2.7l9.8 8.3-4.3.7 2.4 4.5-2.1 1.1-2.4-4.5-3.4 2.9V2.7z"
            fill="#f0f0f0"
            stroke="#1f1f1f"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'shape-rounded':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3" y="4.2" width="14" height="11.6" rx="3.4" />
        </svg>
      );

    case 'shape-rect':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3" y="4.4" width="14" height="11.2" rx="0.6" />
        </svg>
      );

    case 'shape-ellipse':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.5">
          <ellipse cx="10" cy="10" rx="6.8" ry="5.4" />
        </svg>
      );

    case 'shape-polygon':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round">
          <polygon points="10,2.8 16.5,6.5 16.5,13.5 10,17.2 3.5,13.5 3.5,6.5" />
        </svg>
      );

    case 'shape-line':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <line x1="3.4" y1="16.6" x2="16.6" y2="3.4" />
        </svg>
      );

    case 'shape-custom':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
          <polygon points="10,2.5 12.2,7.3 17.5,7.8 13.5,11.3 14.7,16.5 10,13.8 5.3,16.5 6.5,11.3 2.5,7.8 7.8,7.3" />
        </svg>
      );

    case 'hand':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="currentColor">
          <path d="M9.6 2.5c.5 0 1 .4 1 1v5.6h.6V4.1c0-.5.4-1 1-1s1 .4 1 1v5.1h.6V5.7c0-.5.4-.9.9-.9s.9.4.9.9v6.2c0 3.2-2.2 5.6-5.2 5.6-2.4 0-4.3-1.4-5.1-3.5l-1.5-3.4a1 1 0 0 1 1.7-1l1.2 1.9V4.4c0-.5.4-1 1-1s1 .4 1 1v4.7h.5V3.5c0-.6.4-1 1-1z" />
        </svg>
      );

    case 'rotate-view':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15.8 9.2A5.8 5.8 0 1 1 10 4.2c1.8 0 3.4.8 4.5 2.1" />
          <path d="M14.7 3.4v3.1h-3.1" />
        </svg>
      );

    case 'zoom':
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeLinecap="round">
          <circle cx="8.6" cy="8.6" r="5" strokeWidth="1.55" />
          <path d="M6.3 7.2a2.9 2.9 0 0 1 2.7-1.6" strokeWidth="1.1" />
          <line x1="12.4" y1="12.4" x2="16.8" y2="16.8" strokeWidth="2.1" />
        </svg>
      );

    default:
      return (
        <svg viewBox="0 0 20 20" className={base} fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3.5" y="3.5" width="13" height="13" rx="1" />
          {slotId === 'slot-fill' && <line x1="3.5" y1="16.5" x2="16.5" y2="3.5" />}
        </svg>
      );
  }
}

const CornerTriangle: React.FC<{ onClick: (e: React.MouseEvent) => void }> = ({ onClick }) => (
  <span
    onClick={onClick}
    title="More tools in group"
    className="absolute right-[2px] bottom-[2px] w-[6px] h-[6px] flex items-end justify-end opacity-75 hover:opacity-100"
  >
    <svg viewBox="0 0 6 6" className="w-[5px] h-[5px]" fill="currentColor">
      <polygon points="6,1 6,6 1,6" />
    </svg>
  </span>
);

const LeftToolbarInner: React.FC<LeftToolbarProps> = ({
  activeTool,
  onSelectTool,
  foregroundColor,
  backgroundColor,
  onSwapColors,
  onResetColors,
  onOpenColorPicker,
  editingMask,
  onToggleEditMask,
  hasActiveLayerMask,
  toolbarMode = 'auto',
  viewportHeight,
}) => {
  const [slotSelections, setSlotSelections] = useState<Record<string, ToolId>>(() => {
    const map: Record<string, ToolId> = {};
    for (const s of TOOL_SLOTS) map[s.id] = s.tools[0].id;
    return map;
  });
  const [manualDoubleColumn, setManualDoubleColumn] = useState<boolean | null>(null);
  const autoDoubleColumn = (viewportHeight ?? (typeof window !== 'undefined' ? window.innerHeight : 900)) < 760;
  const doubleColumn =
    toolbarMode === 'double'
      ? true
      : toolbarMode === 'single'
      ? false
      : manualDoubleColumn ?? autoDoubleColumn;
  const isCompactHeight = (viewportHeight ?? (typeof window !== 'undefined' ? window.innerHeight : 900)) < 720;
  const [flyout, setFlyout] = useState<{ slotId: string; top: number; left: number } | null>(null);
  const [allToolsMenu, setAllToolsMenu] = useState<{ top: number; left: number } | null>(null);
  const [floatingPos, setFloatingPos] = useState<{ x: number; y: number } | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdTriggeredRef = useRef(false);

  // Clamp floating toolbar back inside viewport when window resizes across laptop/PC monitors
  useEffect(() => {
    if (!floatingPos) return;
    const onResize = () => {
      setFloatingPos((prev) =>
        prev
          ? {
              x: Math.max(4, Math.min(window.innerWidth - 56, prev.x)),
              y: Math.max(4, Math.min(window.innerHeight - 120, prev.y)),
            }
          : null
      );
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [Boolean(floatingPos)]);

  useEffect(() => {
    for (const slot of TOOL_SLOTS) {
      if (slot.tools.some((t) => t.id === activeTool)) {
        setSlotSelections((prev) => (prev[slot.id] === activeTool ? prev : { ...prev, [slot.id]: activeTool }));
      }
    }
  }, [activeTool]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setFlyout(null);
        setAllToolsMenu(null);
      }
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, []);

  const openFlyoutForElement = (slot: ToolSlot, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const estHeight = slot.tools.length * 30 + 12;
    const clampedTop = Math.max(8, Math.min(window.innerHeight - estHeight - 8, rect.top));
    const leftPos = rect.right + 230 > window.innerWidth ? Math.max(8, rect.left - 226) : rect.right + 4;
    setAllToolsMenu(null);
    setFlyout({
      slotId: slot.id,
      top: clampedTop,
      left: leftPos,
    });
  };

  const handleGripPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target instanceof HTMLElement && e.target.closest('button'))) return;
    e.preventDefault();
    setFlyout(null);
    setAllToolsMenu(null);
    const rect = toolbarRef.current?.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const baseX = floatingPos ? floatingPos.x : rect?.left ?? 0;
    const baseY = floatingPos ? floatingPos.y : rect?.top ?? 96;
    let moved = Boolean(floatingPos);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      const nx = Math.max(4, Math.min(window.innerWidth - 54, Math.round(baseX + dx)));
      const ny = Math.max(4, Math.min(window.innerHeight - 120, Math.round(baseY + dy)));
      setFloatingPos({ x: nx, y: ny });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const handleSlotClick = (slot: ToolSlot, el: HTMLElement) => {
    if (holdTriggeredRef.current) {
      holdTriggeredRef.current = false;
      return;
    }
    const current = slotSelections[slot.id] ?? slot.tools[0].id;
    if (activeTool === current && slot.tools.length > 1) {
      if (flyout?.slotId === slot.id) setFlyout(null);
      else openFlyoutForElement(slot, el);
    } else {
      onSelectTool(current);
      setFlyout(null);
      setAllToolsMenu(null);
    }
  };

  const activeFlyoutSlot = flyout ? TOOL_SLOTS.find((s) => s.id === flyout.slotId) ?? null : null;

  return (
    <aside
      ref={toolbarRef}
      style={
        floatingPos
          ? { left: floatingPos.x, top: floatingPos.y, maxHeight: 'calc(100vh - 24px)' }
          : undefined
      }
      className={`${
        doubleColumn ? 'w-[68px]' : 'w-[40px]'
      } ${
        floatingPos
          ? 'fixed z-40 rounded-[3px] border border-[#222222] shadow-2xl'
          : 'shrink-0 z-30 relative border-r border-[#222222]'
      } bg-[#3d3d3d] flex flex-col items-center select-none transition-[width] duration-150`}
    >
      {/* Top Photoshop collapse / column-toggle chevron bar */}
      <div className="w-full h-[14px] bg-[#2f2f2f] border-b border-[#242424] flex items-center justify-between px-1 shrink-0">
        {floatingPos ? (
          <button
            type="button"
            onClick={() => setFloatingPos(null)}
            title="Dock Toolbar Left"
            className="text-[9px] text-[#b0b0b0] hover:text-white leading-none"
          >
            ⇤
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => setManualDoubleColumn(!doubleColumn)}
          title={doubleColumn ? 'Switch to Single-Column Toolbar' : 'Switch to Double-Column Toolbar'}
          className="text-[10px] leading-none text-[#a8a8a8] hover:text-white tracking-tighter px-0.5"
        >
          {doubleColumn ? '«' : '»'}
        </button>
      </div>

      {/* Authentic Photoshop vertical dotted drag grip */}
      <div
        onPointerDown={handleGripPointerDown}
        onDoubleClick={() => setFloatingPos(null)}
        title={floatingPos ? 'Drag to move toolbar (double-click to dock)' : 'Drag to float & move toolbar anywhere'}
        className="w-full h-[11px] bg-[#3d3d3d] border-b border-[#2f2f2f] flex items-center justify-center cursor-grab active:cursor-grabbing shrink-0"
      >
        <div className="flex items-center gap-[2px] opacity-45">
          {Array.from({ length: doubleColumn ? 10 : 7 }).map((_, idx) => (
            <span key={idx} className="w-[1px] h-[5px] bg-[#161616] border-r border-[#636363]" />
          ))}
        </div>
      </div>

      {/* Tool Slots List */}
      <div
        onScroll={() => {
          setFlyout(null);
          setAllToolsMenu(null);
        }}
        className={`${
          doubleColumn ? 'grid grid-cols-2 gap-[2px] px-[3px]' : 'flex flex-col items-center gap-[1px] px-[3px]'
        } w-full pt-[3px] pb-[2px] overflow-y-auto flex-1 min-h-0 scrollbar-none`}
      >
        {TOOL_SLOTS.map((slot) => {
          const currentToolId = slotSelections[slot.id] ?? slot.tools[0].id;
          const currentDef = slot.tools.find((t) => t.id === currentToolId) ?? slot.tools[0];
          const isActive = slot.tools.some((t) => t.id === activeTool);
          const hasFlyout = slot.tools.length > 1;

          return (
            <div key={slot.id} className="relative w-full flex justify-center shrink-0">
              <button
                type="button"
                title={`${currentDef.label}${currentDef.shortcut ? ` (${currentDef.shortcut})` : ''} — ${currentDef.description}${hasFlyout ? ' (Hold or Right-Click for more tools)' : ''}`}
                onPointerDown={(e) => {
                  if (!hasFlyout || e.button !== 0) return;
                  holdTriggeredRef.current = false;
                  const target = e.currentTarget;
                  clearHoldTimer();
                  holdTimerRef.current = window.setTimeout(() => {
                    holdTriggeredRef.current = true;
                    onSelectTool(currentToolId);
                    openFlyoutForElement(slot, target);
                  }, 240);
                }}
                onPointerUp={clearHoldTimer}
                onPointerLeave={clearHoldTimer}
                onClick={(e) => handleSlotClick(slot, e.currentTarget)}
                onContextMenu={(e) => {
                  if (hasFlyout) {
                    e.preventDefault();
                    if (flyout?.slotId === slot.id) setFlyout(null);
                    else openFlyoutForElement(slot, e.currentTarget);
                  }
                }}
                className={`relative w-[32px] ${isCompactHeight ? 'h-[23px]' : 'h-[27px]'} rounded-[3px] flex items-center justify-center transition-colors border ${
                  isActive
                    ? 'bg-[#282828] border-[#666666]/80 text-[#f2f2f2] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]'
                    : 'border-transparent text-[#d4d4d4] hover:bg-[#313131] hover:text-white'
                }`}
              >
                <PsIcon toolId={currentToolId} slotId={slot.id} />
                {hasFlyout && (
                  <CornerTriangle
                    onClick={(e) => {
                      e.stopPropagation();
                      const btn = e.currentTarget.parentElement;
                      if (!btn) return;
                      if (flyout?.slotId === slot.id) setFlyout(null);
                      else openFlyoutForElement(slot, btn);
                    }}
                  />
                )}
              </button>
            </div>
          );
        })}

        {/* Authentic Photoshop "..." Edit / All Tools button */}
        <div className={`relative w-full flex justify-center shrink-0 ${doubleColumn ? 'col-span-2' : ''}`}>
          <button
            type="button"
            title="All Tools Menu (...)"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const estHeight = Math.min(440, window.innerHeight - 24);
              const top = Math.max(8, Math.min(window.innerHeight - estHeight - 8, rect.top - 120));
              setFlyout(null);
              setAllToolsMenu((prev) => (prev ? null : { top, left: rect.right + 4 }));
            }}
            className="relative w-[32px] h-[22px] rounded-[3px] flex items-center justify-center text-[#d4d4d4] hover:bg-[#313131] hover:text-white border border-transparent"
          >
            <svg viewBox="0 0 20 20" className="w-[16px] h-[16px]" fill="currentColor">
              <circle cx="5" cy="10" r="1.55" />
              <circle cx="10" cy="10" r="1.55" />
              <circle cx="15" cy="10" r="1.55" />
            </svg>
            <CornerTriangle
              onClick={(e) => {
                e.stopPropagation();
                const btn = e.currentTarget.parentElement;
                if (!btn) return;
                const rect = btn.getBoundingClientRect();
                const estHeight = Math.min(440, window.innerHeight - 24);
                const top = Math.max(8, Math.min(window.innerHeight - estHeight - 8, rect.top - 120));
                setFlyout(null);
                setAllToolsMenu((prev) => (prev ? null : { top, left: rect.right + 4 }));
              }}
            />
          </button>
        </div>
      </div>

      {/* Fixed-position Sub-Tool Flyout Menu */}
      {flyout && activeFlyoutSlot && (
        <div
          style={{ top: flyout.top, left: flyout.left }}
          className="fixed z-50 bg-[#323232] border border-[#1f1f1f] rounded-[3px] shadow-2xl py-1 min-w-[224px]"
        >
          {activeFlyoutSlot.tools.map((tool) => {
            const selected = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => {
                  setSlotSelections((prev) => ({ ...prev, [activeFlyoutSlot.id]: tool.id }));
                  onSelectTool(tool.id);
                  setFlyout(null);
                }}
                className={`w-full px-2.5 py-1.5 flex items-center justify-between text-[11.5px] text-left transition-colors ${
                  selected ? 'bg-[#4f4f4f] text-white' : 'text-[#dfdfdf] hover:bg-[#3f3f3f] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <span className="w-[4px] h-[4px] rounded-full shrink-0" style={{ backgroundColor: selected ? '#f5f5f5' : 'transparent' }} />
                  <PsIcon toolId={tool.id} slotId={activeFlyoutSlot.id} />
                  <span>{tool.label}</span>
                </span>
                {tool.shortcut && (
                  <span className="font-mono text-[10.5px] text-[#a3a3a3] ml-3">{tool.shortcut}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* All Tools Quick Menu ("...") */}
      {allToolsMenu && (
        <div
          style={{ top: allToolsMenu.top, left: allToolsMenu.left, maxHeight: 'calc(100vh - 20px)' }}
          className="fixed z-50 bg-[#323232] border border-[#1f1f1f] rounded-[3px] shadow-2xl py-1 min-w-[230px] overflow-y-auto"
        >
          <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-[#9f9f9f] border-b border-[#252525]">
            All Tools
          </div>
          {ALL_TOOLS.map((tool) => {
            const parentSlot = TOOL_SLOTS.find((s) => s.tools.some((t) => t.id === tool.id));
            const selected = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => {
                  if (parentSlot) {
                    setSlotSelections((prev) => ({ ...prev, [parentSlot.id]: tool.id }));
                  }
                  onSelectTool(tool.id);
                  setAllToolsMenu(null);
                }}
                className={`w-full px-2.5 py-1 flex items-center justify-between text-[11px] text-left transition-colors ${
                  selected ? 'bg-[#4f4f4f] text-white' : 'text-[#dfdfdf] hover:bg-[#3f3f3f] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <PsIcon toolId={tool.id} slotId={parentSlot?.id ?? ''} />
                  <span>{tool.label}</span>
                </span>
                {tool.shortcut && (
                  <span className="font-mono text-[10px] text-[#a3a3a3] ml-3">{tool.shortcut}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Authentic Photoshop Default/Swap Row + Overlapping FG/BG Swatches + Mask Mode */}
      <div className="flex flex-col items-center gap-[5px] pt-[5px] pb-[6px] border-t border-[#2c2c2c] w-full shrink-0">
        {/* Default (D) & Swap (X) row above swatches */}
        <div className="w-[32px] h-[11px] flex items-center justify-between px-[1px]">
          <button
            type="button"
            title="Default Foreground and Background Colors (D)"
            onClick={onResetColors}
            className="relative w-[10px] h-[10px] flex items-center justify-center opacity-90 hover:opacity-100"
          >
            <span className="absolute right-0 bottom-0 w-[6px] h-[6px] bg-[#ececec] border border-[#242424]" />
            <span className="absolute left-0 top-0 w-[6px] h-[6px] bg-[#121212] border border-[#cfcfcf]" />
          </button>
          <button
            type="button"
            title="Switch Foreground and Background Colors (X)"
            onClick={onSwapColors}
            className="text-[#cfcfcf] hover:text-white flex items-center justify-center"
          >
            <svg viewBox="0 0 12 12" className="w-[10px] h-[10px]" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 3.5H8a1.5 1.5 0 0 1 1.5 1.5v4.5" />
              <path d="M4.2 1.8L2.2 3.5l2 1.7" />
              <path d="M7.8 7.8l1.7 2 1.7-2" />
            </svg>
          </button>
        </div>

        {/* Overlapping FG / BG Color Swatches */}
        <div className="relative w-[32px] h-[29px]">
          <button
            type="button"
            title={`Background Color (${backgroundColor})`}
            onClick={() => onOpenColorPicker('bg')}
            className="absolute right-0 bottom-0 w-[19px] h-[19px] border border-[#d6d6d6] ring-1 ring-[#1c1c1c]"
            style={{ backgroundColor }}
          />
          <button
            type="button"
            title={`Foreground Color (${foregroundColor})`}
            onClick={() => onOpenColorPicker('fg')}
            className="absolute left-0 top-0 w-[19px] h-[19px] border border-[#f2f2f2] ring-1 ring-[#1c1c1c] z-10"
            style={{ backgroundColor: foregroundColor }}
          />
        </div>

        {/* Edit in Mask Mode (Photoshop Quick Mask icon) */}
        <button
          type="button"
          disabled={!hasActiveLayerMask}
          title={hasActiveLayerMask ? 'Toggle Layer Mask Editing Mode' : 'Select a layer with a mask to edit mask'}
          onClick={onToggleEditMask}
          className={`w-[32px] h-[20px] rounded-[3px] flex items-center justify-center border transition-colors ${
            !hasActiveLayerMask
              ? 'border-transparent text-[#6f6f6f] cursor-not-allowed'
              : editingMask
              ? 'border-[#666666]/80 bg-[#282828] text-white'
              : 'border-transparent text-[#cfcfcf] hover:bg-[#313131] hover:text-white'
          }`}
        >
          <svg viewBox="0 0 20 20" className="w-[15px] h-[15px]" fill="none" stroke="currentColor" strokeWidth="1.4">
            <rect x="3" y="4.5" width="14" height="11" rx="0.8" />
            <circle cx="10" cy="10" r="3" />
          </svg>
        </button>

        {/* Bottom screen divider lines matching uploaded Photoshop toolbar */}
        <div className="w-[18px] h-[2px] bg-[#b5b5b5]/80 rounded-full mt-[1px]" />
      </div>
    </aside>
  );
};

export const LeftToolbar = React.memo(LeftToolbarInner);

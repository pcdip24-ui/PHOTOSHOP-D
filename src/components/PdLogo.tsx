import React, { useId } from 'react';

interface PdLogoProps {
  size?: number;
  className?: string;
}

export const PdLogo: React.FC<PdLogoProps> = ({ size = 24, className = '' }) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `pd_bg_${uid}`;
  const borderId = `pd_border_${uid}`;
  const textId = `pd_text_${uid}`;
  const prismId = `pd_prism_${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-label="PHOTOSHOP D Logo"
    >
      <defs>
        <linearGradient id={bgId} x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#071936" />
          <stop offset="55%" stopColor="#041024" />
          <stop offset="100%" stopColor="#020814" />
        </linearGradient>
        <linearGradient id={borderId} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="55%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#818CF8" />
        </linearGradient>
        <linearGradient id={textId} x1="6" y1="8" x2="26" y2="25" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E0F2FE" />
          <stop offset="50%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#60A5FA" />
        </linearGradient>
        <linearGradient id={prismId} x1="20" y1="4" x2="29" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#A855F7" stopOpacity="0.7" />
        </linearGradient>
      </defs>

      {/* Rounded studio tile */}
      <rect x="1.25" y="1.25" width="29.5" height="29.5" rx="7" fill={`url(#${bgId})`} />
      <rect x="1.25" y="1.25" width="29.5" height="29.5" rx="7" stroke={`url(#${borderId})`} strokeWidth="1.5" />

      {/* Subtle corner studio prism fold */}
      <path d="M21 2.2H24.2C27.2 2.2 29.8 4.8 29.8 7.8V10.8L21 2.2Z" fill={`url(#${prismId})`} opacity="0.28" />

      {/* Geometric 'P' monogram */}
      <path
        d="M7.2 22.8V9.2H12.5C15.15 9.2 16.75 10.65 16.75 13.05C16.75 15.5 15.1 16.95 12.45 16.95H9.95V22.8H7.2ZM9.95 14.7H12.15C13.35 14.7 14.05 14.05 14.05 13.05C14.05 12.05 13.35 11.42 12.15 11.42H9.95V14.7Z"
        fill={`url(#${textId})`}
      />

      {/* Geometric 'D' monogram */}
      <path
        d="M17.85 22.8V9.2H21.75C25.55 9.2 27.6 11.75 27.6 16C27.6 20.25 25.55 22.8 21.75 22.8H17.85ZM20.55 20.42H21.7C23.85 20.42 24.85 18.9 24.85 16C24.85 13.1 23.85 11.58 21.7 11.58H20.55V20.42Z"
        fill={`url(#${textId})`}
      />

      {/* Crisp cyan studio underline accent */}
      <rect x="7.2" y="24.5" width="17.6" height="1.5" rx="0.75" fill="#38BDF8" opacity="0.7" />
    </svg>
  );
};

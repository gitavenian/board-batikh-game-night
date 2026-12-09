import type { CSSProperties } from 'react';

/** The approved cartoon crown (screens/endnight/EndNight-Champion.html). */
export function Crown({ width = 110, style }: { width?: number; style?: CSSProperties }) {
  return (
    <svg width={width} height={(width * 93) / 110} viewBox="-6 -6 132 112" style={{ overflow: 'visible', ...style }} aria-hidden="true">
      <g transform="translate(0 7)" fill="#0E0F24">
        <path d="M10 80 L6 26 L36 52 L60 12 L84 52 L114 26 L110 80 Z" />
        <path d="M10 80 L110 80 L108 96 L12 96 Z" />
        <circle cx="6" cy="24" r="9" />
        <circle cx="60" cy="10" r="9" />
        <circle cx="114" cy="24" r="9" />
      </g>
      <path d="M10 80 L6 26 L36 52 L60 12 L84 52 L114 26 L110 80 Z" fill="#FFC94A" stroke="#0E0F24" strokeWidth="6" strokeLinejoin="round" />
      <path d="M10 80 L110 80 L108 96 L12 96 Z" fill="#E8302E" stroke="#0E0F24" strokeWidth="6" strokeLinejoin="round" />
      <circle cx="6" cy="24" r="9" fill="#FFF4D6" stroke="#0E0F24" strokeWidth="5" />
      <circle cx="60" cy="10" r="9" fill="#FFF4D6" stroke="#0E0F24" strokeWidth="5" />
      <circle cx="114" cy="24" r="9" fill="#FFF4D6" stroke="#0E0F24" strokeWidth="5" />
      <circle cx="60" cy="64" r="9" fill="#38D17A" stroke="#0E0F24" strokeWidth="5" />
    </svg>
  );
}

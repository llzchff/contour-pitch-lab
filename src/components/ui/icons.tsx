import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const PlayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 3.5v9l7-4.5-7-4.5Z" fill="currentColor" stroke="none" />
  </Svg>
);
export const PauseIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4" y="3.5" width="2.6" height="9" rx="0.6" fill="currentColor" stroke="none" />
    <rect x="9.4" y="3.5" width="2.6" height="9" rx="0.6" fill="currentColor" stroke="none" />
  </Svg>
);
export const StopIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor" stroke="none" />
  </Svg>
);
export const ToStartIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 3.5v9" />
    <path d="M12.5 3.8v8.4L6 8l6.5-4.2Z" fill="currentColor" stroke="none" />
  </Svg>
);
export const FolderIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 4.5c0-.6.4-1 1-1h3l1.5 1.5H13c.6 0 1 .4 1 1V12c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1V4.5Z" />
  </Svg>
);
export const PanelRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <path d="M10 2.5v11" />
  </Svg>
);
export const LockIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="7" width="10" height="7" rx="1.5" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
  </Svg>
);
export const WaveIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M1.5 8h1.5M4.5 5v6M7 2.5v11M9.5 5.5v5M12 4v8M14.5 8h0" />
  </Svg>
);
export const DownloadIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.5h10" />
  </Svg>
);
export const CloseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
);
export const CheckIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 8.5l3 3 6-7" />
  </Svg>
);
export const ChevronIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 4l4 4-4 4" />
  </Svg>
);
export const AlertIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2.2 14.3 13H1.7L8 2.2Z" />
    <path d="M8 6.5v3M8 11.3v.2" />
  </Svg>
);
export const SparkIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2v3M8 11v3M2 8h3M11 8h3M3.8 3.8l2 2M10.2 10.2l2 2M3.8 12.2l2-2M10.2 5.8l2-2" />
  </Svg>
);
export const ResetIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 8a5 5 0 1 0 1.5-3.6" />
    <path d="M3 2.5V5h2.5" />
  </Svg>
);

/** Brand mark: two note blocks under a contour. */
export function LogoMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#131722" stroke="#23293A" />
      <rect x="5" y="18" width="9" height="3.5" rx="1.5" fill="#F59E0B" />
      <rect x="16" y="11.5" width="11" height="3.5" rx="1.5" fill="#F59E0B" />
      <path d="M4 23c3-1 5-3.5 7-3.5s3 1 5-5.5 4-1.5 6-2.5 4 .5 6-1" fill="none" stroke="#38BDF8" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
export const RepeatIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 7V6a2 2 0 0 1 2-2h7.5M10.5 2 12.5 4l-2 2" />
    <path d="M13 9v1a2 2 0 0 1-2 2H3.5M5.5 14l-2-2 2-2" />
  </Svg>
);
export const FitIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 1.8v3.4M6.3 3.5 8 1.8l1.7 1.7M8 14.2v-3.4M6.3 12.5 8 14.2l1.7-1.7" />
    <path d="M3 8h10" />
  </Svg>
);
export const FollowIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 2.5v11" />
    <path d="M9 5.5 11.5 8 9 10.5M11.5 8H8.5" />
  </Svg>
);
export const PlusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3.5v9M3.5 8h9" />
  </Svg>
);
export const MinusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 8h9" />
  </Svg>
);
export const MergeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 5h4.5M2 11h4.5M6.5 5c2 0 2 3 4 3M6.5 11c2 0 2-3 4-3M10.5 8H14M12 6l2 2-2 2" />
  </Svg>
);
export const TrashIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
  </Svg>
);
export const UndoIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 3 2.5 6l3 3" />
    <path d="M2.5 6h7a4 4 0 0 1 0 8H7" />
  </Svg>
);
export const RedoIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10.5 3l3 3-3 3" />
    <path d="M13.5 6h-7a4 4 0 0 0 0 8H9" />
  </Svg>
);
export const KeyboardIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="1.5" y="4" width="13" height="8.5" rx="1.5" />
    <path d="M4 6.5h.01M6.5 6.5h.01M9 6.5h.01M11.5 6.5h.01M4 9h.01M11.5 9h.01M6 10h4" />
  </Svg>
);
export const ImageIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
    <path d="M3.5 11l3-3.2 2.2 2.2 1.6-1.6 2.2 2.6" />
    <circle cx="11" cy="5.5" r="1" />
  </Svg>
);
export const MidiIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M5 8.3h.01M11 8.3h.01M6 5.6h.01M10 5.6h.01M8 4.8h.01M6.5 11.5h3" />
  </Svg>
);
export const ProjectIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 1.8H4.5A1.3 1.3 0 0 0 3.2 3.1v9.8a1.3 1.3 0 0 0 1.3 1.3h7a1.3 1.3 0 0 0 1.3-1.3V5.1z" />
    <path d="M9.5 1.8v3.3h3.3M5.6 9.5h4.8M5.6 11.7h3" />
  </Svg>
);
export const DataIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 2.5c-1.6 0-2 .7-2 2v1.3c0 .9-.5 1.7-1.5 2.2 1 .5 1.5 1.3 1.5 2.2v1.3c0 1.3.4 2 2 2M10.5 2.5c1.6 0 2 .7 2 2v1.3c0 .9.5 1.7 1.5 2.2-1 .5-1.5 1.3-1.5 2.2v1.3c0 1.3-.4 2-2 2" />
  </Svg>
);
export const InfoIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M8 7.3v3.6M8 5h.01" />
  </Svg>
);
export const MicIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5.6" y="1.6" width="4.8" height="8" rx="2.4" />
    <path d="M3.3 7.6a4.7 4.7 0 0 0 9.4 0M8 12.3v2.2M5.6 14.5h4.8" />
  </Svg>
);
export const PitchLineIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M1.5 8h13" />
    <path d="M2 11.5c1.6 0 2-2.5 3.5-2.5S7.4 11 9 11s2-5 3.4-5c.7 0 1.1.5 1.6 1" strokeOpacity="0.55" />
    <circle cx="9" cy="8" r="1.6" />
  </Svg>
);

import type { ImgHTMLAttributes, ReactNode, SVGProps } from 'react';
import lamOrbitIcon from '../assets/lam-orbit-icon.png';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 18, children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      {children}
    </svg>
  );
}

export function IconLogo({
  size = 24,
  className = '',
  ...props
}: ImgHTMLAttributes<HTMLImageElement> & { size?: number }) {
  return (
    <img
      src={lamOrbitIcon}
      width={size}
      height={size}
      alt=""
      aria-hidden
      className={`LAMLogo LAMOrbitLogo ${className}`.trim()}
      {...props}
    />
  );
}

export function IconOverview(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 10.5 12 4l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
      <path d="M9 21V12h6v9" />
    </Svg>
  );
}
export function IconSessions(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </Svg>
  );
}
export function IconRelay(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 12h4l2-5 4 10 2-5h4" />
    </Svg>
  );
}
export function IconProviders(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 2 2 7l10 5 10-5-10-5z" />
      <path d="M2 17l10 5 10-5M2 12l10 5 10-5" />
    </Svg>
  );
}
export function IconSync(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 16h5v5" />
    </Svg>
  );
}
export function IconSettings(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
    </Svg>
  );
}
export function IconRefresh(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </Svg>
  );
}
export function IconUsers(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </Svg>
  );
}
export function IconActivity(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </Svg>
  );
}
export function IconClock(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </Svg>
  );
}
export function IconCopy(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </Svg>
  );
}
export function IconInfo(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4M12 8h.01" />
    </Svg>
  );
}
export function IconExternalLink(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
    </Svg>
  );
}
export function IconClose(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={2}>
      <path d="M18 6 6 18M6 6l12 12" />
    </Svg>
  );
}
export function IconArrowLeft(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={2}>
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    </Svg>
  );
}
export function IconChevronRight(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={2}>
      <path d="m9 18 6-6-6-6" />
    </Svg>
  );
}
export function IconOrbit(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="2.75" />
      <path d="M19.2 6.8c2 2 1.1 6.1-2 9.2s-7.2 4-9.2 2-1.1-6.1 2-9.2 7.2-4 9.2-2Z" />
      <path d="M5.5 4.5v3M4 6h3" strokeWidth={1.6} />
    </Svg>
  );
}
export function IconGoogle({ size = 18, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
      <path
        d="M21.8 12.23c0-.68-.06-1.36-.18-2.02H12v3.83h5.5a4.7 4.7 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.46Z"
        fill="#4285F4"
      />
      <path
        d="M12 22c2.76 0 5.08-.91 6.77-2.47l-3.3-2.56c-.92.62-2.09.98-3.47.98-2.67 0-4.93-1.8-5.74-4.22H2.85v2.64A10 10 0 0 0 12 22Z"
        fill="#34A853"
      />
      <path
        d="M6.26 13.73A5.98 5.98 0 0 1 5.95 12c0-.6.11-1.18.31-1.73V7.63H2.85A10 10 0 0 0 2 12c0 1.61.39 3.14 1.07 4.37l3.19-2.64Z"
        fill="#FBBC05"
      />
      <path
        d="M12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.07 3 14.76 2 12 2a10 10 0 0 0-9.15 5.63l3.41 2.64C7.07 7.85 9.33 6.05 12 6.05Z"
        fill="#EA4335"
      />
    </svg>
  );
}
export function IconSun(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </Svg>
  );
}
export function IconMoon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </Svg>
  );
}
export function IconDevice(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
      <line x1="8" y1="21" x2="16" y2="21" />
      <line x1="12" y1="17" x2="12" y2="21" />
    </Svg>
  );
}
export function IconSliders(props: IconProps) {
  return (
    <Svg {...props}>
      <line x1="4" y1="21" x2="4" y2="14" />
      <line x1="4" y1="10" x2="4" y2="3" />
      <line x1="12" y1="21" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12" y2="3" />
      <line x1="20" y1="21" x2="20" y2="16" />
      <line x1="20" y1="12" x2="20" y2="3" />
      <line x1="2" y1="14" x2="6" y2="14" />
      <line x1="10" y1="8" x2="14" y2="8" />
      <line x1="18" y1="16" x2="22" y2="16" />
    </Svg>
  );
}
export function IconPlus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5 12h14M12 5v14" />
    </Svg>
  );
}
export function IconPlay(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 3v18l15-9z" />
    </Svg>
  );
}
export function IconPencil(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </Svg>
  );
}
export function IconKey(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3M15.5 7.5L14 9" />
    </Svg>
  );
}
export function IconCloud(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M17.5 19A3.5 3.5 0 0 0 21 15.5c0-2.79-2.54-4.5-5-4.5-.42-1.04-1.21-1.88-2.22-2.38A5.5 5.5 0 0 0 4 12c0 2.62 1.84 5 4.5 5M12 12v6M9 15l3-3 3 3" />
    </Svg>
  );
}
export function IconTrash(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6l-1 15H6L5 6" />
      <path d="M10 11v6M14 11v6" />
    </Svg>
  );
}
export function IconDots(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="2" fill="currentColor" />
      <circle cx="12" cy="5" r="2" fill="currentColor" />
      <circle cx="12" cy="19" r="2" fill="currentColor" />
    </Svg>
  );
}

function IconNavigationGear(props: IconProps) {
  return (
    <Svg {...props}>
      <g transform="translate(-1.8 -1.7)">
        <path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.8-.7a8 8 0 0 1-2.2 1.3l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-2.2-1.3l-1.8.7-1.4-2.4 1.5-1.2a8 8 0 0 1 0-2.6l-1.5-1.2 1.4-2.4 1.8.7a8 8 0 0 1 2.2-1.3l.3-1.8h2.8l.3 1.8a8 8 0 0 1 2.2 1.3l1.8-.7 1.4 2.4-1.5 1.2a8 8 0 0 1 0 2.6Z" />
        <circle cx="13.8" cy="13.7" r="2.3" />
      </g>
    </Svg>
  );
}

function IconNavigationRouting(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="5" r="2" />
      <circle cx="5" cy="16" r="2" />
      <circle cx="19" cy="16" r="2" />
      <circle cx="12" cy="12" r="1" />
      <path d="m10 7-4 6m8-6 4 6M8 17h8" />
    </Svg>
  );
}

function IconNavigationChart(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="14" width="4" height="7" rx="1" />
      <rect x="10" y="9" width="4" height="12" rx="1" />
      <rect x="17" y="3" width="4" height="18" rx="1" />
    </Svg>
  );
}

export type NavIconName = 'overview' | 'sessions' | 'relay' | 'providers' | 'monitor' | 'settings';

const navIcons: Record<NavIconName, (p: IconProps) => JSX.Element> = {
  overview: IconOverview,
  sessions: IconSessions,
  relay: IconRelay,
  providers: IconNavigationRouting,
  monitor: IconNavigationChart,
  settings: IconNavigationGear,
};

export function NavIcon({ name, ...props }: { name: NavIconName } & IconProps) {
  const C = navIcons[name];
  return <C {...props} />;
}

export type MetricIconName = 'accounts' | 'sessions' | 'providers' | 'quota';

export function MetricIcon({ name, ...props }: { name: MetricIconName } & IconProps) {
  if (name === 'accounts') return <IconUsers {...props} />;
  if (name === 'sessions') return <IconActivity {...props} />;
  if (name === 'providers') return <IconProviders {...props} />;
  return <IconClock {...props} />;
}

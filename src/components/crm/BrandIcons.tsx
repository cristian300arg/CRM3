import { useId } from 'react';
import { Mail } from 'lucide-react';

export function BeliraEmblem({ size = 48, className = '' }: { size?: number; className?: string }) {
  const haloId = useId();
  const topGradId = useId();
  const bottomGradId = useId();
  const sheenId = useId();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={haloId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.28" />
          <stop offset="65%" stopColor="#3B82F6" stopOpacity="0.10" />
          <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={topGradId} x1="22" y1="16" x2="94" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="45%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>

        <linearGradient id={bottomGradId} x1="28" y1="52" x2="98" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4F46E5" />
          <stop offset="52%" stopColor="#8B5CF6" />
          <stop offset="100%" stopColor="#C084FC" />
        </linearGradient>

        <linearGradient id={sheenId} x1="28" y1="18" x2="86" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.45" />
          <stop offset="50%" stopColor="#C4B5FD" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.20" />
        </linearGradient>
      </defs>

      <circle cx="60" cy="60" r="56" fill={`url(#${haloId})`} />

      {/* Top ribbon loop of stylized B */}
      <path
        d="M31 21H67.5C82.4 21 92 28.8 92 40C92 49.4 84.8 55.6 74.6 57.6C61.8 60.1 47.2 59.6 35.8 59.6L47.5 44.8H63.8C69.4 44.8 72.8 42.6 72.8 39.2C72.8 35.6 69.4 33.6 63.8 33.6H43.4L31 50.6V21Z"
        fill={`url(#${topGradId})`}
        stroke={`url(#${sheenId})`}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />

      {/* Bottom sweeping ribbon loop of stylized B */}
      <path
        d="M31 50.6L43.2 44.8H69.6C85.6 44.8 96 53.6 96 67.4C96 82.6 83.8 94.5 65.2 94.5H27.8L38.6 80.2H62.8C71 80.2 75.8 75.8 75.8 69.4C75.8 63.4 70.6 59.4 62.4 59.4H39.8L31 70.2V50.6Z"
        fill={`url(#${bottomGradId})`}
        stroke={`url(#${sheenId})`}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BeliraLogo({
  variant = 'vertical',
  className = '',
}: {
  variant?: 'vertical' | 'horizontal' | 'mark';
  className?: string;
}) {
  if (variant === 'mark') {
    return <BeliraEmblem size={42} className={className} />;
  }

  if (variant === 'horizontal') {
    return (
      <div className={`inline-flex items-center gap-3 ${className}`}>
        <BeliraEmblem size={42} className="shrink-0" />
        <div className="min-w-0 leading-none">
          <p className="text-[19px] font-extrabold tracking-[0.07em] text-foreground whitespace-nowrap">
            BELIRA
          </p>
          <p className="text-[11.5px] font-medium text-muted-foreground mt-1 whitespace-nowrap">
            Tu negocio conectado
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-center text-center select-none ${className}`}>
      <BeliraEmblem size={66} />
      <p className="mt-1.5 text-[25px] font-extrabold tracking-[0.07em] text-foreground leading-none whitespace-nowrap">
        BELIRA
      </p>
      <p className="mt-1.5 text-[12px] font-medium text-muted-foreground tracking-[0.01em] whitespace-nowrap">
        Tu negocio conectado
      </p>
    </div>
  );
}

export const GmotionsEmblem = BeliraEmblem;
export const GmotionsLogo = BeliraLogo;

export function WhatsAppBrandIcon({ size = 34 }: { size?: number }) {
  const iconSize = Math.round(size * 0.58);
  return (
    <span
      className="inline-flex items-center justify-center rounded-xl shrink-0 shadow-sm"
      style={{
        width: size,
        height: size,
        backgroundColor: '#25D366',
        color: '#FFFFFF',
      }}
      aria-hidden="true"
    >
      <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="currentColor">
        <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.47 0 .11 5.36.11 11.95c0 2.11.55 4.17 1.6 5.99L0 24l6.24-1.64a11.9 11.9 0 0 0 5.82 1.49h.01c6.59 0 11.95-5.36 11.95-11.95 0-3.19-1.24-6.19-3.5-8.42Zm-8.46 18.35h-.01a9.89 9.89 0 0 1-5.04-1.38l-.36-.21-3.7.97.99-3.61-.24-.37a9.88 9.88 0 0 1-1.52-5.28c0-5.46 4.44-9.9 9.91-9.9 2.64 0 5.13 1.03 7 2.9a9.82 9.82 0 0 1 2.9 7c0 5.46-4.44 9.9-9.93 9.9Zm5.43-7.42c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.08-.3-.15-1.25-.46-2.38-1.47-.88-.78-1.47-1.75-1.65-2.05-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.08-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.21 5.09 4.5.71.31 1.27.49 1.7.63.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z" />
      </svg>
    </span>
  );
}

export function InstagramBrandIcon({ size = 34 }: { size?: number }) {
  const iconSize = Math.round(size * 0.58);
  return (
    <span
      className="inline-flex items-center justify-center rounded-xl shrink-0 shadow-sm"
      style={{
        width: size,
        height: size,
        background:
          'radial-gradient(circle at 30% 107%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285AEB 90%)',
        color: '#FFFFFF',
      }}
      aria-hidden="true"
    >
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
        <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
        <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
      </svg>
    </span>
  );
}

export function EmailChannelIcon({ size = 34 }: { size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-xl shrink-0 border border-primary/30 bg-primary/12 text-primary"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <Mail size={Math.round(size * 0.52)} />
    </span>
  );
}

export function GoogleBrandIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" style={{ display: 'block' }} aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

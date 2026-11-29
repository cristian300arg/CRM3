import { useId } from 'react';
import { Mail } from 'lucide-react';

export function GmotionsEmblem({ size = 48, className = '' }: { size?: number; className?: string }) {
  const haloId = useId();
  const cBaseGradId = useId();
  const cSpecGradId = useId();
  const sevenGradId = useId();
  const bevelLightId = useId();
  const bevelGoldId = useId();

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
        <radialGradient id={haloId} cx="52%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#D6B56D" stopOpacity="0.22" />
          <stop offset="65%" stopColor="#D6B56D" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#D6B56D" stopOpacity="0" />
        </radialGradient>

        {/* Left C piece: brushed platinum-champagne metallic gradient */}
        <linearGradient id={cBaseGradId} x1="28" y1="14" x2="70" y2="106" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#D7C3A4" />
          <stop offset="22%" stopColor="#FFF7E6" />
          <stop offset="46%" stopColor="#D9C8B2" />
          <stop offset="72%" stopColor="#7C6B57" />
          <stop offset="92%" stopColor="#B49E83" />
          <stop offset="100%" stopColor="#948069" />
        </linearGradient>

        {/* Secondary radial sheen on top-left of the C */}
        <radialGradient id={cSpecGradId} cx="35%" cy="28%" r="45%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.72" />
          <stop offset="50%" stopColor="#F5E6CA" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>

        {/* Right 7 piece: rich warm brushed gold */}
        <linearGradient id={sevenGradId} x1="60" y1="52" x2="103" y2="105" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF1BD" />
          <stop offset="24%" stopColor="#F4CD73" />
          <stop offset="62%" stopColor="#DDA441" />
          <stop offset="100%" stopColor="#B87D22" />
        </linearGradient>

        {/* Subtle 3D chamfer edge highlights */}
        <linearGradient id={bevelLightId} x1="16" y1="14" x2="88" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.75" />
          <stop offset="55%" stopColor="#E6D4B8" stopOpacity="0.25" />
          <stop offset="100%" stopColor="#5C4D3B" stopOpacity="0.45" />
        </linearGradient>
        <linearGradient id={bevelGoldId} x1="60" y1="52" x2="104" y2="105" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF8D6" stopOpacity="0.85" />
          <stop offset="50%" stopColor="#F4CE74" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#7D5110" stopOpacity="0.55" />
        </linearGradient>
      </defs>

      <circle cx="60" cy="60" r="56" fill={`url(#${haloId})`} />

      {/* Left Sculpted Champagne-Platinum C Sweep */}
      <path
        d="M 94.8 31.2 C 86.2 19.6 73.1 13 58.6 13 C 33.4 13 13 33.4 13 58.8 C 13 84.5 33.2 105.5 58.4 106.4 L 74.2 84.4 C 70.1 86.3 65.4 87.2 60.2 87.2 C 44.6 87.2 32.6 74.6 32.6 58.9 C 32.6 43.4 44.8 31.2 60.4 31.2 C 68.4 31.2 75.7 34.8 80.7 40.9 L 94.8 31.2 Z"
        fill={`url(#${cBaseGradId})`}
        stroke={`url(#${bevelLightId})`}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M 94.8 31.2 C 86.2 19.6 73.1 13 58.6 13 C 33.4 13 13 33.4 13 58.8 C 13 84.5 33.2 105.5 58.4 106.4 L 74.2 84.4 C 70.1 86.3 65.4 87.2 60.2 87.2 C 44.6 87.2 32.6 74.6 32.6 58.9 C 32.6 43.4 44.8 31.2 60.4 31.2 C 68.4 31.2 75.7 34.8 80.7 40.9 L 94.8 31.2 Z"
        fill={`url(#${cSpecGradId})`}
      />

      {/* Right Sculpted Warm Gold 7 Hook separated by diagonal slit */}
      <path
        d="M 62.5 52.5 L 101.2 52.5 C 104.2 52.5 106.5 54.8 106.2 57.8 C 104.7 79.4 88.6 101.6 64.2 106.5 C 74.8 96.4 81.4 84.2 82.8 70.6 L 62.5 70.6 C 61.1 70.6 60 69.5 60 68.1 L 60 55 C 60 53.6 61.1 52.5 62.5 52.5 Z"
        fill={`url(#${sevenGradId})`}
        stroke={`url(#${bevelGoldId})`}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function GmotionsLogo({
  variant = 'vertical',
  className = '',
}: {
  variant?: 'vertical' | 'horizontal' | 'mark';
  className?: string;
}) {
  if (variant === 'mark') {
    return <GmotionsEmblem size={42} className={className} />;
  }

  if (variant === 'horizontal') {
    return (
      <div className={`inline-flex items-center gap-3 ${className}`}>
        <GmotionsEmblem size={42} className="shrink-0" />
        <div className="min-w-0 leading-none">
          <p className="text-[18px] font-extrabold tracking-[0.08em] text-white whitespace-nowrap">
            GMOTIONS
          </p>
          <p className="text-[11.5px] font-medium text-[#e4e4e7] mt-1 whitespace-nowrap">
            Tu negocio conectado
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-center text-center select-none ${className}`}>
      <GmotionsEmblem size={66} />
      <p className="mt-2 text-[24px] font-extrabold tracking-[0.07em] text-white leading-none whitespace-nowrap">
        GMOTIONS
      </p>
      <p className="mt-1.5 text-[12px] font-medium text-[#e4e4e7] tracking-[0.01em] whitespace-nowrap">
        Tu negocio conectado
      </p>
    </div>
  );
}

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
      className="inline-flex items-center justify-center rounded-xl shrink-0 border border-[#D6B56D]/35 bg-[#1A160E] text-[#D6B56D]"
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

import { useState } from 'react';
import { LOGO_PATH } from '../lib/api';

interface SchoolLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

export function SchoolLogo({ size = 'md' }: SchoolLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const dims =
    size === 'lg' ? 'w-20 h-20' : size === 'sm' ? 'w-9 h-9' : 'w-11 h-11';

  if (imgFailed) {
    return (
      <div
        className={`${dims} rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0`}
        aria-label="شعار مدرسة إيديفيس الأخضرية"
      >
        <svg viewBox="0 0 64 64" className="w-4/5 h-4/5" fill="none">
          <path
            d="M14 26A20 20 0 0 1 50 26"
            stroke="#1d4ed8"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <polygon points="27,10 29,14 33,14 30,17 31,21 27,18 23,21 24,17 21,14 25,14" fill="#d97706" />
          <polygon points="37,10 39,14 43,14 40,17 41,21 37,18 33,21 34,17 31,14 35,14" fill="#d97706" />
          <path d="M18 28L32 21L46 28L32 35Z" fill="#1e3a8a" />
          <path d="M14 48C20 44 26 44 32 48C38 44 44 44 50 48V36C44 32 38 32 32 36C26 32 20 32 14 36Z" fill="#1d4ed8" />
        </svg>
      </div>
    );
  }

  return (
    <img
      src={LOGO_PATH}
      alt="شعار مدرسة إيديفيس الأخضرية"
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={`${dims} rounded-xl object-contain bg-white border border-blue-100 p-0.5 shrink-0`}
    />
  );
}

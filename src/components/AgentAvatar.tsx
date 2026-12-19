import { useState } from 'react';
import { resolveAvatarSrc } from '../lib/toolsCatalog';

interface AgentAvatarProps {
  name: string;
  avatarKey: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASS = {
  sm: 'w-8 h-8 rounded-md text-xs',
  md: 'w-11 h-11 rounded-lg text-sm',
  lg: 'w-14 h-14 rounded-xl text-base',
};

export function AgentAvatar({ name, avatarKey, size = 'md' }: AgentAvatarProps) {
  const [failed, setFailed] = useState(false);
  const src = resolveAvatarSrc(avatarKey);
  const monogram = (name || 'A').trim().slice(0, 1).toUpperCase();

  if (src && !failed) {
    return (
      <div
        className={`${SIZE_CLASS[size]} overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0`}
      >
        <img
          src={src}
          alt={`${name} 图标`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${SIZE_CLASS[size]} shrink-0 bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-800 dark:to-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold flex items-center justify-center select-none`}
      aria-hidden="true"
    >
      {monogram}
    </div>
  );
}

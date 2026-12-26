'use client';

import Image from 'next/image';
import { useState } from 'react';
import { nameInitials } from '@/lib/utils';

interface PlayerAvatarProps {
  src: string | null | undefined;
  name: string | null | undefined;
  /** Size, shape and initials size, e.g. `h-9 w-9 rounded-full text-xs`. */
  className: string;
  /** Leave empty where the name is already shown beside it. */
  alt?: string;
}

/** A Steam avatar, or the player's initials when there is none or it fails to load. */
export default function PlayerAvatar({ src, name, className, alt = '' }: PlayerAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  return (
    <span className={`relative shrink-0 overflow-hidden flex items-center justify-center bg-surface-hover text-text-muted font-semibold ${className}`}>
      {src && failedSrc !== src ? (
        <Image src={src} alt={alt} fill unoptimized className="object-cover" onError={() => setFailedSrc(src)} />
      ) : (
        <span {...(alt ? { role: 'img', 'aria-label': alt } : { 'aria-hidden': true })}>{nameInitials(name)}</span>
      )}
    </span>
  );
}

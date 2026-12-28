'use client';

import Image from 'next/image';
import type { ImageProps } from 'next/image';
import { ImageOff } from 'lucide-react';
import { useState } from 'react';

/** A map image that, if it fails, leaves a theme-colored placeholder in the same box; a new `src` retries. */
export default function MapImage({ alt, onError, ...props }: ImageProps) {
  const [failedSrc, setFailedSrc] = useState<ImageProps['src'] | null>(null);

  if (failedSrc === props.src) {
    const { fill, width, height, className = '', style } = props;
    return (
      <div
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
        aria-hidden={alt ? undefined : true}
        className={`${fill ? 'absolute inset-0' : ''} flex items-center justify-center bg-surface-hover text-text-placeholder ${className}`}
        style={fill ? style : { width, height, ...style }}
      >
        {/* A decorative backdrop (alt="") stays blank, so no icon sits behind the content over it. */}
        {alt && <ImageOff className="h-1/3 w-1/3 max-h-10 max-w-10" aria-hidden />}
      </div>
    );
  }

  return (
    <Image
      alt={alt}
      onError={(event) => {
        setFailedSrc(props.src);
        onError?.(event);
      }}
      {...props}
    />
  );
}

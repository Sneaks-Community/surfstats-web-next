import type { ComponentProps } from 'react';
import MapImage from '@/components/MapImage';

interface ArtLightProps extends ComponentProps<'div'> {
  /** The picture; without one the light is neutral. */
  src: string | null;
  onPictureLoad?: () => void;
  onPictureError?: () => void;
}

/** A picture's colors as soft light; `.art-light` keeps text readable over any picture. Also rendered on
 * the server, so the callbacks are passed on as they are: a function made here could not reach the client. */
export default function ArtLight({ src, onPictureLoad, onPictureError, className = '', ...props }: ArtLightProps) {
  const image = { alt: '', unoptimized: true, fill: true, loading: 'eager', className: 'object-cover', referrerPolicy: 'no-referrer' } as const;
  return (
    <div className={`art-light forced-colors:hidden print:hidden ${className}`} aria-hidden {...props}>
      {src && (
        <>
          {/* The first gives the hue, the second the shading. */}
          <MapImage src={src} onLoad={onPictureLoad} onError={onPictureError} {...image} />
          <MapImage src={src} {...image} />
        </>
      )}
    </div>
  );
}

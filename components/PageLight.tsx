'use client';

import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import ArtLight from '@/components/ArtLight';

/** What lights the page: its own picture, else the site's. Undefined until known, null for none. */
interface Pictures {
  page?: string | null;
  site?: string | null;
}

const SetPicturesContext = createContext<Dispatch<SetStateAction<Pictures>> | null>(null);

/** Lights the page with `src` for as long as it is mounted; `site` is the light pages without a picture share. */
export function PageLight({ src, from = 'page' }: { src: string | null; from?: keyof Pictures }) {
  const setPictures = useContext(SetPicturesContext);
  useEffect(() => {
    setPictures?.((all) => ({ ...all, [from]: src }));
    return () => setPictures?.((all) => ({ ...all, [from]: null }));
  }, [src, from, setPictures]);
  return null;
}

/** One picture's light; it stays invisible until the picture has loaded, then fades in over the last one. */
function Layer({ src, onFailed, onCovered }: { src: string | null; onFailed: () => void; onCovered: () => void }) {
  const [ready, setReady] = useState(src === null);
  return (
    <ArtLight
      src={src}
      onPictureLoad={() => setReady(true)}
      onPictureError={onFailed}
      onAnimationEnd={onCovered}
      data-ready={ready || undefined}
      className="page-light fixed inset-x-0 top-0 -z-10 h-lvh"
    />
  );
}

/** Draws the light behind every page and keeps it across navigation, so one page's light blends into the next. */
export function PageLightProvider({ children }: { children: React.ReactNode }) {
  const [pictures, setPictures] = useState<Pictures>({});
  const [failed, setFailed] = useState<Array<string | null>>([]);
  const [layers, setLayers] = useState<Array<{ id: number; src: string | null }>>([]);

  const top = layers.at(-1);
  // A picture that failed counts as none, for the page and the site alike.
  const usable = (picture: Pictures['page']) => (picture && failed.includes(picture) ? null : picture);
  const src = usable(pictures.page) ?? usable(pictures.site);
  if (src !== undefined && (!top || top.src !== src)) setLayers([...layers, { id: (top?.id ?? 0) + 1, src }]);

  return (
    <SetPicturesContext value={setPictures}>
      {layers.map((layer) => (
        <Layer
          key={layer.id}
          src={layer.src}
          onFailed={() => setFailed((all) => [...all, layer.src])}
          onCovered={() => setLayers((all) => all.filter(({ id }) => id >= layer.id))}
        />
      ))}
      {children}
    </SetPicturesContext>
  );
}

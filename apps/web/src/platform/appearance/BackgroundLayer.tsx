// The page background behind the shell (owner 20/12): a still background, an animated one (CSS,
// paused unless motion is allowed) or a muted looping video (paused while the tab is hidden).
// A scrim of the theme's colour sits over animations and videos so headings stay readable.
import { useEffect, useRef } from "react";
import { useAppearance } from "./AppearanceProvider";
import "./motion.css";

export function BackgroundLayer() {
  const { layer, moving, dark } = useAppearance();
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const sync = () => {
      if (document.hidden) v.pause();
      else void v.play().catch(() => undefined);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [layer?.video?.src]);
  if (!layer) return null;
  return (
    <div
      aria-hidden="true"
      data-testid="background-layer"
      className={`pointer-events-none fixed inset-0 -z-10 ${dark ? "ogc-dark" : ""} ${moving ? "" : "ogc-still"}`}
      style={layer.css && !layer.animation ? { background: layer.css } : undefined}
    >
      {layer.animation ? (
        <div className={`ogc-anim ${layer.animation}`}>
          <i />
          <i />
          <i />
        </div>
      ) : null}
      {layer.video ? (
        <video
          ref={video}
          key={layer.video.src}
          className="absolute inset-0 h-full w-full object-cover"
          src={layer.video.src}
          {...(layer.video.poster ? { poster: layer.video.poster } : {})}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
        />
      ) : null}
      {layer.animation || layer.video ? <div className="absolute inset-0" style={{ background: layer.scrim }} /> : null}
    </div>
  );
}

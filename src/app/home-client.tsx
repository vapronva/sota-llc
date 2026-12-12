"use client";

import * as Sentry from "@sentry/nextjs";
import dynamic from "next/dynamic";
import {
  type ActionDispatch,
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { preload } from "react-dom";

import type { LoadedSlide } from "~/components/noise-scene";
import { copy } from "~/data/copy";
import slides from "~/data/slides.json";
import { useDeviceOrientation } from "~/hooks/use-device-orientation";
import { useLanguage } from "~/hooks/use-language";

const NoiseScene = dynamic(
  () => import("~/components/noise-scene").then((module) => module.NoiseScene),
  { ssr: false },
);

const SLIDE_DURATION_MS = 7_500;
const TRANSITION_DURATION_MS = 3_500;
const FIRST_SLIDE_GRACE_MS = 3_000;
const [firstSlide] = slides;

type SlideImage =
  | { kind: "pending" }
  | { kind: "loaded"; slide: LoadedSlide }
  | { kind: "failed" };

interface SlideshowState {
  images: SlideImage[];
  currentIndex: number | null;
  shownSlide: LoadedSlide | null;
  isFirstSlideOverdue: boolean;
  isWebglLost: boolean;
}

type SlideshowAction =
  | { kind: "imageLoaded"; index: number; slide: LoadedSlide }
  | { kind: "imageFailed"; index: number }
  | { kind: "advanced" }
  | { kind: "slideShown"; slide: LoadedSlide }
  | { kind: "firstSlideOverdue" }
  | { kind: "webglLost" };

const initialState: SlideshowState = {
  images: slides.map(() => ({ kind: "pending" })),
  currentIndex: null,
  shownSlide: null,
  isFirstSlideOverdue: false,
  isWebglLost: false,
};

function replaceImage(images: SlideImage[], index: number, image: SlideImage) {
  return images.map((current, i) => (i === index ? image : current));
}

function findNextLoadedIndex(images: SlideImage[], fromIndex: number) {
  for (let step = 1; step < images.length; step++) {
    const index = (fromIndex + step) % images.length;
    if (images[index]?.kind === "loaded") return index;
  }
  return null;
}

function slideshowReducer(
  state: SlideshowState,
  action: SlideshowAction,
): SlideshowState {
  switch (action.kind) {
    case "imageLoaded":
      return {
        ...state,
        images: replaceImage(state.images, action.index, {
          kind: "loaded",
          slide: action.slide,
        }),
        currentIndex: state.currentIndex ?? action.index,
      };
    case "imageFailed":
      return {
        ...state,
        images: replaceImage(state.images, action.index, { kind: "failed" }),
      };
    case "advanced": {
      if (state.currentIndex === null) return state;
      const nextIndex = findNextLoadedIndex(state.images, state.currentIndex);
      return nextIndex === null ? state : { ...state, currentIndex: nextIndex };
    }
    case "slideShown":
      return { ...state, shownSlide: action.slide };
    case "firstSlideOverdue":
      return { ...state, isFirstSlideOverdue: true };
    case "webglLost":
      return { ...state, shownSlide: null, isWebglLost: true };
  }
}

async function loadSlideImage(url: string) {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = url;
  await image.decode();
  const canRotate = window.matchMedia("(pointer: coarse)").matches;
  const width = Math.max(
    window.innerWidth,
    screen.width,
    canRotate ? screen.height : 0,
  );
  const height = Math.max(
    window.innerHeight,
    screen.height,
    canRotate ? screen.width : 0,
  );
  const scale = Math.min(
    1,
    Math.max(width / image.naturalWidth, height / image.naturalHeight),
  );
  return createImageBitmap(image, {
    imageOrientation: "flipY",
    resizeQuality: "high",
    resizeWidth: Math.ceil(image.naturalWidth * scale),
    resizeHeight: Math.ceil(image.naturalHeight * scale),
  });
}

let reducedMotionQuery: MediaQueryList | undefined;
const getReducedMotionQuery = () =>
  (reducedMotionQuery ??= window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ));

function subscribeReducedMotion(onChange: () => void) {
  const query = getReducedMotionQuery();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function useIsReducedMotion() {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => getReducedMotionQuery().matches,
    () => false,
  );
}

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

let webglSupportCache: boolean | undefined;

function detectWebglSupport() {
  try {
    const context = document.createElement("canvas").getContext("webgl2");
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    return context !== null;
  } catch {
    return false;
  }
}

const subscribeNever = () => () => undefined;

function useWebglSupport() {
  return useSyncExternalStore(
    subscribeNever,
    () => (webglSupportCache ??= detectWebglSupport()),
    () => null,
  );
}

function useSlideLoading({
  images,
  isFirstSlideOverdue,
  isReducedMotion,
  isEnabled,
  dispatch,
}: {
  images: SlideImage[];
  isFirstSlideOverdue: boolean;
  isReducedMotion: boolean;
  isEnabled: boolean;
  dispatch: ActionDispatch<[SlideshowAction]>;
}) {
  const requestedSlidesRef = useRef(new Set<number>());
  useEffect(() => {
    if (!isEnabled) return;
    const isLimitedToFirstSlide =
      (images[0]?.kind === "pending" && !isFirstSlideOverdue) ||
      (isReducedMotion && images.some((image) => image.kind === "loaded"));
    const requested = requestedSlidesRef.current;
    slides.forEach((slide, index) => {
      if (requested.has(index) || (isLimitedToFirstSlide && index > 0)) return;
      requested.add(index);
      loadSlideImage(slide.url).then(
        (image) =>
          dispatch({ kind: "imageLoaded", index, slide: { ...slide, image } }),
        () => {
          Sentry.captureMessage("Failed to load slide image", {
            level: "error",
            extra: { url: slide.url },
          });
          dispatch({ kind: "imageFailed", index });
        },
      );
    });
  }, [images, isFirstSlideOverdue, isReducedMotion, isEnabled, dispatch]);
  useEffect(() => {
    if (isEnabled) return;
    for (const image of images)
      if (image.kind === "loaded") image.slide.image.close();
  }, [images, isEnabled]);
  useEffect(() => {
    if (!isEnabled) return;
    const timeout = setTimeout(
      () => dispatch({ kind: "firstSlideOverdue" }),
      FIRST_SLIDE_GRACE_MS,
    );
    return () => clearTimeout(timeout);
  }, [isEnabled, dispatch]);
}

export default function HomeClient({ currentYear }: { currentYear: number }) {
  if (firstSlide) {
    preload(firstSlide.url, {
      as: "image",
      crossOrigin: "anonymous",
      fetchPriority: "high",
    });
  }
  const language = useLanguage();
  const [state, dispatch] = useReducer(slideshowReducer, initialState);
  const { images, currentIndex, shownSlide, isFirstSlideOverdue } = state;
  const isReducedMotion = useIsReducedMotion();
  const isHidden = useSyncExternalStore(
    subscribeVisibility,
    () => document.hidden,
    () => false,
  );
  const webglSupport = useWebglSupport();
  const creditRef = useRef<HTMLAnchorElement>(null);
  const [isCreditHovered, setIsCreditHovered] = useState(false);
  const [isCreditFocused, setIsCreditFocused] = useState(false);
  const isSceneEnabled =
    webglSupport === true &&
    !state.isWebglLost &&
    images.some((image) => image.kind !== "failed");
  const isFallback = webglSupport !== null && !isSceneEnabled;
  const tiltRef = useDeviceOrientation(shownSlide !== null && !isReducedMotion);
  const current = currentIndex === null ? undefined : images[currentIndex];
  const currentSlide = current?.kind === "loaded" ? current.slide : undefined;
  const isCreditHeld = isCreditHovered || isCreditFocused;
  const canAdvance =
    shownSlide !== null &&
    !isReducedMotion &&
    !isCreditHeld &&
    !isHidden &&
    currentIndex !== null &&
    findNextLoadedIndex(images, currentIndex) !== null;
  useSlideLoading({
    images,
    isFirstSlideOverdue,
    isReducedMotion,
    isEnabled: isSceneEnabled,
    dispatch,
  });
  useEffect(() => {
    if (!canAdvance) return;
    const timeout = setTimeout(
      () => dispatch({ kind: "advanced" }),
      SLIDE_DURATION_MS,
    );
    return () => clearTimeout(timeout);
  }, [canAdvance, currentIndex]);
  return (
    <main>
      <div aria-hidden="true" className="fixed inset-0">
        {isFallback ? (
          <div className="grain-overlay animate-fade-in absolute inset-0" />
        ) : null}
        {isSceneEnabled ? (
          <Sentry.ErrorBoundary onError={() => dispatch({ kind: "webglLost" })}>
            <NoiseScene
              currentSlide={currentSlide}
              isShown={shownSlide !== null}
              isHidden={isHidden}
              onSlideShown={(slide) => dispatch({ kind: "slideShown", slide })}
              slideDurationMs={SLIDE_DURATION_MS}
              transitionDurationMs={TRANSITION_DURATION_MS}
              isReducedMotion={isReducedMotion}
              isPaused={isCreditHeld}
              tiltRef={tiltRef}
              creditRef={creditRef}
              onContextLost={() => dispatch({ kind: "webglLost" })}
            />
          </Sentry.ErrorBoundary>
        ) : null}
      </div>
      <div className="p-safe-4 md:p-safe-6 lg:p-safe-8 animate-fade-in pointer-events-none relative flex min-h-dvh flex-col justify-between gap-6">
        <div className="space-y-2">
          <h1
            translate="no"
            className="text-5xl tracking-tighter text-white md:text-7xl lg:text-8xl"
          >
            SOTA
          </h1>
          <p className="grid max-w-md text-sm tracking-wide text-white/70 md:text-base lg:text-lg">
            {Object.entries(copy).map(([locale, { tagline }]) => (
              <span
                key={locale}
                lang={locale}
                aria-hidden={locale !== language}
                className="transition-[opacity,translate,visibility] delay-120 duration-280 ease-out [grid-area:1/1] aria-hidden:invisible aria-hidden:translate-y-[0.3em] aria-hidden:opacity-0 aria-hidden:delay-0 aria-hidden:duration-120 aria-hidden:ease-in first:aria-hidden:-translate-y-[0.3em] motion-reduce:transition-none"
              >
                {tagline}
              </span>
            ))}
          </p>
        </div>
        <footer className="flex min-h-17 flex-col items-start gap-1 text-xs text-white/50 md:min-h-0 md:flex-row md:items-end md:justify-between md:gap-6">
          <span translate="no" className="shrink-0">
            sota.llc / {currentYear}
          </span>
          {shownSlide ? (
            <a
              ref={creditRef}
              href={shownSlide.creditLink}
              target="_blank"
              rel="noopener noreferrer"
              onPointerEnter={(event) =>
                setIsCreditHovered(event.pointerType !== "touch")
              }
              onPointerLeave={() => setIsCreditHovered(false)}
              onPointerDown={() => setIsCreditFocused(false)}
              onFocus={(event) =>
                setIsCreditFocused(
                  event.currentTarget.matches(":focus-visible"),
                )
              }
              onBlur={() => setIsCreditFocused(false)}
              className="animate-fade-in pointer-events-auto -mb-[8px] inline-flex min-h-14 transform-gpu items-center py-3 text-balance backface-hidden hover:text-white/80 focus-visible:text-white/80 active:text-white/80 md:-mb-3 md:min-h-11 md:items-end md:text-right"
            >
              {shownSlide.credit[language]}
            </a>
          ) : null}
        </footer>
      </div>
    </main>
  );
}

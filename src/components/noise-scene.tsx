"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as Sentry from "@sentry/nextjs";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { MathUtils, type ShaderMaterial, Texture, Vector2 } from "three";

import type slides from "~/data/slides.json";
import type { TiltPosition } from "~/hooks/use-device-orientation";

const CONTEXT_RESTORE_GRACE_MS = 5_000;
const MAX_FRAME_DELTA_S = 0.1;

const BASE_ZOOM = 1.04;
const ZOOM_TRAVEL = 0.08;
const MAX_ZOOM = BASE_ZOOM + ZOOM_TRAVEL;
const ZOOM_EASE_RANGE = ZOOM_TRAVEL / 4;

const VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  #include <common>
  uniform float uTime;
  uniform sampler2D uTexture;
  uniform float uScreenAspect;
  uniform float uTextureAspect;
  uniform vec2 uFocus;
  uniform float uFade;
  uniform float uZoom;
  uniform vec2 uMouse;
  varying vec2 vUv;
  void main() {
    vec2 scale = min(vec2(uScreenAspect / uTextureAspect, uTextureAspect / uScreenAspect), 1.0);
    vec2 center = clamp(uFocus, scale * 0.5, 1.0 - scale * 0.5);
    vec2 parallaxOffset = (uMouse - 0.5) * 0.035;
    vec2 zoomedUv = ((vUv - 0.5) * scale + center - 0.5) / uZoom + 0.5 + parallaxOffset;
    vec2 aberration = vec2(length(vUv - 0.5) * 0.002, 0.0);
    vec3 color = vec3(
      texture2D(uTexture, zoomedUv + aberration).r,
      texture2D(uTexture, zoomedUv).g,
      texture2D(uTexture, zoomedUv - aberration).b
    );
    color = pow(color * 0.3, vec3(1.2)) * smoothstep(0.0, 1.0, uFade);
    color += (rand(vUv * (uTime + 1.0)) - 0.5) * 0.16;
    vec2 vignetteUv = vUv * (1.0 - vUv);
    color *= pow(vignetteUv.x * vignetteUv.y * 15.0, 0.25);
    gl_FragColor = vec4(color, 1.0);
  }
`;

export type LoadedSlide = (typeof slides)[number] & { image: ImageBitmap };

type ShaderUniforms = ReturnType<typeof createUniforms>;

function createUniforms() {
  return {
    uTime: { value: 0 },
    uTexture: { value: null as Texture<ImageBitmap> | null },
    uScreenAspect: { value: 1 },
    uTextureAspect: { value: 1 },
    uFocus: { value: new Vector2(0.5, 0.5) },
    uFade: { value: 1 },
    uZoom: { value: BASE_ZOOM },
    uMouse: { value: new Vector2(0.5, 0.5) },
  };
}

function showSlide(
  uniforms: ShaderUniforms,
  { image, focusX, focusY }: LoadedSlide,
) {
  uniforms.uTexture.value?.dispose();
  const texture = new Texture(image);
  texture.needsUpdate = true;
  uniforms.uTexture.value = texture;
  uniforms.uTextureAspect.value = image.width / image.height;
  uniforms.uFocus.value.set(focusX, 1 - focusY);
  uniforms.uZoom.value = BASE_ZOOM;
}

function approachMaxZoom(zoom: number, linearStep: number) {
  return zoom + linearStep * Math.min(1, (MAX_ZOOM - zoom) / ZOOM_EASE_RANGE);
}

function useContextLossFallback(onContextLost: () => void) {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const handleContextNotRestored = useEffectEvent(() => {
    Sentry.captureMessage("WebGL context was not restored", "warning");
    onContextLost();
  });
  useEffect(() => {
    const canvas = gl.domElement;
    let fallbackTimeout: ReturnType<typeof setTimeout> | undefined;
    const updateFallbackTimeout = () => {
      clearTimeout(fallbackTimeout);
      if (document.hidden || !gl.getContext().isContextLost()) return;
      fallbackTimeout = setTimeout(
        () => handleContextNotRestored(),
        CONTEXT_RESTORE_GRACE_MS,
      );
    };
    const handleRestored = () => {
      clearTimeout(fallbackTimeout);
      invalidate();
    };
    document.addEventListener("visibilitychange", updateFallbackTimeout);
    canvas.addEventListener("webglcontextlost", updateFallbackTimeout);
    canvas.addEventListener("webglcontextrestored", handleRestored);
    return () => {
      clearTimeout(fallbackTimeout);
      document.removeEventListener("visibilitychange", updateFallbackTimeout);
      canvas.removeEventListener("webglcontextlost", updateFallbackTimeout);
      canvas.removeEventListener("webglcontextrestored", handleRestored);
    };
  }, [gl, invalidate]);
}

interface NoisePlaneProps {
  currentSlide: LoadedSlide;
  onSlideShown: (slide: LoadedSlide) => void;
  slideDurationMs: number;
  transitionDurationMs: number;
  isReducedMotion: boolean;
  isPaused: boolean;
  tiltRef: RefObject<TiltPosition | null>;
  creditRef: RefObject<HTMLAnchorElement | null>;
}

interface NoiseSceneProps extends Omit<NoisePlaneProps, "currentSlide"> {
  currentSlide: LoadedSlide | undefined;
  isShown: boolean;
  isHidden: boolean;
  onContextLost: () => void;
}

function NoisePlane({
  currentSlide,
  onSlideShown,
  slideDurationMs,
  transitionDurationMs,
  isReducedMotion,
  isPaused,
  tiltRef,
  creditRef,
}: NoisePlaneProps) {
  const clock = useThree((state) => state.clock);
  const invalidate = useThree((state) => state.invalidate);
  const initialUniforms = useMemo(() => createUniforms(), []);
  const materialRef = useRef<ShaderMaterial>(null);
  const mouseTarget = useMemo(() => new Vector2(0.5, 0.5), []);
  useLayoutEffect(() => {
    clock.getDelta();
    invalidate();
  }, [currentSlide, isReducedMotion, isPaused, clock, invalidate]);
  useFrame(({ size, pointer }, deltaS) => {
    const material = materialRef.current;
    if (!material) return;
    const uniforms = material.uniforms as ShaderUniforms;
    const stepS = Math.min(deltaS, MAX_FRAME_DELTA_S);
    const texture = uniforms.uTexture.value;
    const isCut = isReducedMotion || !texture;
    const isLeaving =
      !texture || (!isPaused && texture.image !== currentSlide.image);
    const fadeStep = (deltaS * 1000) / (transitionDurationMs / 2);
    uniforms.uFade.value = isCut
      ? 1
      : MathUtils.clamp(
          uniforms.uFade.value + (isLeaving ? -fadeStep : fadeStep),
          0,
          1,
        );
    if (creditRef.current) {
      creditRef.current.style.opacity = String(
        MathUtils.smoothstep(uniforms.uFade.value, 0, 1),
      );
    }
    if (isLeaving && (isCut || uniforms.uFade.value === 0)) {
      showSlide(uniforms, currentSlide);
      onSlideShown(currentSlide);
    }
    uniforms.uScreenAspect.value = size.width / size.height;
    if (isReducedMotion) {
      uniforms.uMouse.value.set(0.5, 0.5);
      return;
    }
    uniforms.uZoom.value = approachMaxZoom(
      uniforms.uZoom.value,
      (stepS * 1000 * ZOOM_TRAVEL) / slideDurationMs,
    );
    uniforms.uTime.value = (uniforms.uTime.value + stepS) % 10;
    const tilt = tiltRef.current;
    mouseTarget.set(
      tilt ? tilt.x * 0.5 + 0.5 : pointer.x * 0.15 + 0.5,
      tilt ? tilt.y * 0.5 + 0.5 : pointer.y * 0.15 + 0.5,
    );
    uniforms.uMouse.value.lerp(mouseTarget, 1 - 0.95 ** (stepS * 60));
  });
  return (
    <mesh>
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        ref={materialRef}
        vertexShader={VERTEX_SHADER}
        fragmentShader={FRAGMENT_SHADER}
        uniforms={initialUniforms}
      />
    </mesh>
  );
}

function SceneContents({
  currentSlide,
  onContextLost,
  ...planeProps
}: Omit<NoiseSceneProps, "isShown" | "isHidden">) {
  useContextLossFallback(onContextLost);
  if (!currentSlide) return null;
  return <NoisePlane currentSlide={currentSlide} {...planeProps} />;
}

export function NoiseScene({
  isShown,
  isHidden,
  ...contentsProps
}: NoiseSceneProps) {
  const { currentSlide, isReducedMotion } = contentsProps;
  const isAnimated =
    currentSlide !== undefined && !isReducedMotion && !isHidden;
  return (
    <Canvas
      className={`transition-opacity duration-1000 ease-out motion-reduce:transition-none ${isShown ? "" : "opacity-0"}`}
      frameloop={isAnimated ? "always" : "demand"}
      gl={{
        antialias: false,
        depth: false,
        stencil: false,
        alpha: false,
        powerPreference: "low-power",
      }}
      dpr={1}
    >
      <SceneContents {...contentsProps} />
    </Canvas>
  );
}

"use client";

import { useEffect, useRef } from "react";

export interface TiltPosition {
  x: number;
  y: number;
}

type PermissionedOrientationEvent = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};

const RAD_PER_DEG = Math.PI / 180;
const MAX_TILT = Math.PI / 4;
const NEUTRAL_PITCH = Math.PI / 4;

const clampUnit = (value: number) => Math.max(-1, Math.min(1, value));

function toScreenTilt(
  betaDeg: number,
  gammaDeg: number,
  screenAngleDeg: number,
) {
  const beta = betaDeg * RAD_PER_DEG;
  const gamma = gammaDeg * RAD_PER_DEG;
  const angle = screenAngleDeg * RAD_PER_DEG;
  const right = Math.cos(beta) * Math.sin(gamma);
  const top = Math.sin(beta);
  const x = right * Math.cos(angle) + top * Math.sin(angle);
  const y = top * Math.cos(angle) - right * Math.sin(angle);
  const z = Math.cos(beta) * Math.cos(gamma);
  return {
    x: clampUnit(Math.asin(clampUnit(x)) / MAX_TILT),
    y: clampUnit((Math.atan2(y, z) - NEUTRAL_PITCH) / MAX_TILT),
  };
}

function isTouchOnlyDevice() {
  return window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}

export function useDeviceOrientation(isEnabled: boolean) {
  const tiltRef = useRef<TiltPosition | null>(null);
  useEffect(() => {
    if (!isEnabled || typeof DeviceOrientationEvent === "undefined") return;
    if (!isTouchOnlyDevice()) return;
    let isActive = true;
    const handleOrientation = ({ beta, gamma }: DeviceOrientationEvent) => {
      if (beta === null || gamma === null) return;
      tiltRef.current = toScreenTilt(
        beta,
        gamma,
        screen.orientation?.angle ?? 0,
      );
    };
    const listenToOrientation = () =>
      window.addEventListener("deviceorientation", handleOrientation);
    const orientationEvent: PermissionedOrientationEvent =
      DeviceOrientationEvent;
    const handleBackgroundClick = ({ target }: MouseEvent) => {
      if (!(target instanceof HTMLCanvasElement)) return;
      window.removeEventListener("click", handleBackgroundClick);
      orientationEvent
        .requestPermission?.()
        .then((permission) => {
          if (isActive && permission === "granted") listenToOrientation();
        })
        .catch(() => undefined);
    };
    if (orientationEvent.requestPermission) {
      window.addEventListener("click", handleBackgroundClick);
    } else {
      listenToOrientation();
    }
    return () => {
      isActive = false;
      window.removeEventListener("click", handleBackgroundClick);
      window.removeEventListener("deviceorientation", handleOrientation);
      tiltRef.current = null;
    };
  }, [isEnabled]);
  return tiltRef;
}

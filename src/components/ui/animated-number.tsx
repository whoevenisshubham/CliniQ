"use client";

import React, { useEffect, useState } from "react";
import { useReducedMotion, useSpring } from "framer-motion";

interface AnimatedNumberProps {
  value: number;
  format?: (val: number) => string;
  className?: string;
}

export function AnimatedNumber({ value, format, className }: AnimatedNumberProps) {
  const reducedMotion = useReducedMotion();
  const spring = useSpring(reducedMotion ? value : 0, {
    stiffness: 120,
    damping: 22,
    mass: 0.7,
  });
  const [display, setDisplay] = useState<number>(reducedMotion ? value : 0);

  useEffect(() => {
    if (reducedMotion) {
      spring.jump(value);
      return;
    }
    spring.set(value);
  }, [value, reducedMotion, spring]);

  useEffect(() => {
    const unsubscribe = spring.on("change", (latest) => {
      setDisplay(Math.round(latest));
    });
    return () => unsubscribe();
  }, [spring]);

  const rendered = reducedMotion ? value : display;
  return (
    <span className={className}>
      {format ? format(rendered) : rendered.toLocaleString("en-IN")}
    </span>
  );
}

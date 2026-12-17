import { useLayoutEffect, useState } from "react";

/**
 * Tracks the active target element inside a container and returns layout-space
 * coordinates so a single shared indicator bar/pill glides seamlessly between
 * tabs rather than popping in and out per button.
 */
export function useSlidingIndicator(
  containerRef,
  activeKey,
  selectorAttr = "data-tab-key",
  layoutKey = ""
) {
  const [indicator, setIndicator] = useState({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    visible: false,
    animate: false,
  });

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || activeKey == null) {
      setIndicator((prev) =>
        prev.visible ? { ...prev, visible: false, animate: false } : prev
      );
      return undefined;
    }

    const findTarget = () => {
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(String(activeKey))
          : String(activeKey).replace(/"/g, '\\"');
      return container.querySelector(`[${selectorAttr}="${escaped}"]`);
    };

    const measure = (allowAnimate) => {
      const target = findTarget();
      if (
        !target ||
        container.offsetWidth === 0 ||
        container.offsetHeight === 0 ||
        target.offsetWidth === 0 ||
        target.offsetHeight === 0
      ) {
        setIndicator((prev) =>
          prev.visible ? { ...prev, visible: false, animate: false } : prev
        );
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();

      // Divide out any ancestor entrance scale transform (e.g., modalIn scaling from 0.9 -> 1)
      const rawScaleX = container.offsetWidth
        ? containerRect.width / container.offsetWidth
        : 1;
      const rawScaleY = container.offsetHeight
        ? containerRect.height / container.offsetHeight
        : 1;
      const scaleX = rawScaleX > 0.2 ? rawScaleX : 1;
      const scaleY = rawScaleY > 0.2 ? rawScaleY : 1;

      const left =
        Math.round(
          ((targetRect.left - containerRect.left) / scaleX -
            container.clientLeft +
            container.scrollLeft) *
            100
        ) / 100;
      const top =
        Math.round(
          ((targetRect.top - containerRect.top) / scaleY -
            container.clientTop +
            container.scrollTop) *
            100
        ) / 100;
      const width = Math.round((targetRect.width / scaleX) * 100) / 100;
      const height = Math.round((targetRect.height / scaleY) * 100) / 100;

      setIndicator((prev) => {
        const unchanged =
          prev.visible &&
          Math.abs(prev.left - left) < 0.25 &&
          Math.abs(prev.top - top) < 0.25 &&
          Math.abs(prev.width - width) < 0.25 &&
          Math.abs(prev.height - height) < 0.25;
        if (unchanged) return prev;
        return {
          left,
          top,
          width,
          height,
          visible: true,
          animate: allowAnimate && prev.visible,
        };
      });
    };

    measure(true);

    let observer;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        measure(false);
      });
      observer.observe(container);
      const currentTarget = findTarget();
      if (currentTarget) observer.observe(currentTarget);
    }

    return () => {
      if (observer) observer.disconnect();
    };
  }, [containerRef, activeKey, selectorAttr, layoutKey]);

  // A stable reference width lets CSS interpolate position and extent as one
  // transform, including when the user selects another tab during the slide.
  const underline = selectorAttr === "data-settings-tab";
  const { width, height, left, top } = indicator;
  const style = {
    width: 64,
    height: underline ? 2 : height,
    transformOrigin: "left top",
    transform: `translate3d(${left}px, ${underline ? top + height - 2 : top}px, 0) scaleX(${width / 64})`,
  };
  return { ...indicator, style };
}

package com.navodita.pulse;

/** Physical pixels in the window, independent of CSS density and refresh rate. */
final class KeyboardMotion {
    private Object running;
    private int target;
    private int current;

    void prepare(Object animation) {
        running = animation;
    }

    // Android dispatches the END insets between onPrepare and onStart.
    // Don't let that layout move the composer ahead of the keyboard.
    void apply(int systemBottom, int imeBottom) {
        target = Math.max(systemBottom, imeBottom);
        if (running == null) current = target;
    }

    void progress(int systemBottom, int imeBottom) {
        if (running != null) current = Math.max(systemBottom, imeBottom);
    }

    boolean end(Object animation) {
        if (running != animation) return false;
        running = null;
        current = target;
        return true;
    }

    int targetInset() {
        return target;
    }

    boolean owns(Object animation) {
        return running == animation;
    }

    boolean animating() {
        return running != null;
    }

    int inset() {
        return current;
    }

    int bottom(int parentHeight, int top) {
        return Math.max(top + 1, parentHeight - current);
    }
}

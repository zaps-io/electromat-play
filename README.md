# Play ZAPS EMPIRE

**Public board:** [https://zaps-io.github.io/electromat-play/](https://zaps-io.github.io/electromat-play/)

The station is not built yet. The continent already is.

The world map is a painted hex map of the lower 48, in the layout of a 4X strategy map: state names, rivers, city banners, lenses, and a minimap. Phoenix starts as your depot. Zoom in or double-click it to enter the yard. Crew trucks build the chargers. Traffic drives in, plugs in, and pays. Voltspan, Gridhawk, and Arcway hold their own depots. Those sites never become yours.

Map art is adapted from [usaciv](https://karpathy.ai/usaciv/) by Andrej Karpathy, MIT. See `LICENSES/usaciv-MIT.txt`.

This is **not** the FPV night-shift game.

## Brand

Official cream/red Zaps wordmarks only (`assets/brand/zaps-wordmark-only-*.svg`, viewBox 0 0 932 310 path fills). Kiosk bolt is `assets/brand/bolt-*.svg`. Letterforms are never generated. No CRT, scanlines, or mix-blend on the mark.

Palette: `#E63225` identity · `#1E1E24` charcoal · `#E89A2E` amber (information) · `#00D4F5` cyan (structure) · `#F5F0E8` cream yards · `#B8BCC0` chrome.

## How to play

1. Open the public link. The country is the world map. Double-click Phoenix, or zoom into it, to enter the yard in the Pilot Age with three crew trucks. M returns to the map. `/?yard=1` opens the yard directly.
2. Drag a box or click a crew truck. Right-click the ground to move, a scrapyard or city hall to gather, or a scaffold to build. `.` jumps to the next idle crew.
3. The command grid is the bottom right. `W` arms a DC charger, then click a free pad on your plot. `Tab` opens training and the permit office. Semis arrive only at an MCS bay, and only in the Megawatt Age (`Z`).
4. The top bar is Capital, Grid MW, Permits, Copper/Steel, and crews. The minimap is the bottom left. The portrait sits bottom center.
5. Research the next age from the emblem under the wordmark. Fleet needs four DC chargers and a Warehouse. The pad is paved when Fleet finishes. Megawatt needs a Substation, a Lounge, and a second city.
6. Arrow keys pan. The wheel zooms from the region down to a site. Pause, 1, 2, and 4 set the clock.

## Local

Any static server from this directory:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

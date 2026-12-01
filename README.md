# Tribal Lands

A browser god game in voxels: shape the land, grow your tribe, work miracles and humble your rivals.
It's a homage to the classic god games of the 16-bit era, with its own worlds, people and art.

You are the god of the **Dawn tribe**. Your followers wander a floating island looking for flat
land to settle. Raise and lower the earth to give them room, and their tents grow into huts,
cottages, longhouses, keeps and castles. More people means more mana. Spend it on earthquakes,
swamps, volcanoes and floods, or raise a champion. The **Dusk tribe** and its god are doing the
same on the far side of the island. Wipe them out to claim the world and move on to the next.

## Play

- **Desktop:** click to use the selected power (right click lowers or raises instead). Drag or use
  WASD / arrows to look around, right-drag or Q / E to turn, wheel or Z / X to zoom. Keys 1-8 pick a
  power, F / G / H set Settle / Gather / Fight. Esc pauses, M toggles sound.
- **Phone and tablet:** tap to use a power, long-press for the opposite. Drag or use the joystick
  to look around, pinch to zoom, twist to turn. Powers and behaviours are on the toolbar.
- **Gamepad:** left stick looks around, right stick turns and zooms, A / B cast, LB / RB pick a
  power, X / Y change behaviour, Start pauses.

Worlds cycle through four lands (green meadows, sun-baked dunes, frozen steppe and the ember
wastes with their lava seas), and every world's rival is a little sharper than the last.

## Run it

```sh
npm install
npm run dev      # http://localhost:5221/tribal-lands/
npm run build    # production build in dist/
```

Add `?tier=high|mobile-high|mid|low` to the URL to force a graphics quality tier.

## Credits

All worlds, names, characters, art, sound and music are original and generated in code.
Built with [three.js](https://threejs.org/), [nipplejs](https://github.com/yoannmoinet/nipplejs),
TypeScript and Vite. MIT licensed.
